import { z } from "npm:zod@4.3.6";

// @dougschaefer/writing-voice
//
// Profiles, references and standalone anti-patterns have independent histories.
// The schema below is intentionally flat and string-heavy for the big fields
// (voiceIdentity, proseRules, positioningFramework) because voice definitions
// are prose, not structured data, and forcing them into nested objects would
// just make them harder to write and harder to read without adding any
// validation value. The structured fields (tiers, audiences, documentTypes,
// antiPatterns) earn their schemas because they're enumerable and the AI
// needs to be able to index into them by name.

const Roles = z.array(z.string().trim().max(80));
const FidelityPolicy = z.object({
  expressions: z.array(z.string().trim().min(1).regex(/[\p{L}\p{N}]/u)).default(
    [],
  ).refine(
    (values) =>
      new Set(values.map((v) => words(normalize(v)).join(" "))).size ===
        values.length,
    "Duplicate expression",
  ),
  qualifiers: z.array(z.string().trim().min(1)).default([]),
  connectors: z.array(z.string().trim().min(1)).default([]),
  commands: z.array(z.string().trim().min(1)).default([]),
  longWords: z.number().int().positive().default(35),
  shortWords: z.number().int().positive().default(10),
}).strict().refine(
  (p) => p.longWords > p.shortWords,
  "Long threshold must exceed short threshold",
);
const Policy = z.object({
  fidelity: FidelityPolicy.optional(),
  checkRepetition: z.boolean().optional(),
  paragraphGap: z.number().int().nonnegative().optional(),
  watchPhrases: z.array(z.string()).optional(),
  allowPhrases: z.array(z.string()).optional(),
  includePhrases: z.boolean().optional(),
  verbosity: z.enum(["concise", "balanced", "expansive"]).optional(),
  editing: z.enum(["light", "standard", "tight"]).optional(),
  maxWords: z.number().int().positive().optional(),
  headings: z.enum(["avoid", "when-useful"]).optional(),
  lists: z.enum(["avoid", "when-useful"]).optional(),
}).strict();
const Economy = z.object({
  defaults: Policy.optional(),
  conversation: Policy.optional(),
  document: Policy.optional(),
}).strict();
const ReviewInput = z.object({
  draft: z.string().trim().min(1),
  previousDraft: z.string().optional(),
  paragraphRoles: Roles.default([]),
  relatedDrafts: z.array(z.string().trim().min(1)).default([]),
  mode: z.enum(["conversation", "document"]),
  references: z.array(z.string().min(1)).default([]),
  tier: z.string().optional(),
  documentType: z.string().optional(),
  audience: z.string().optional(),
  intent: z.string().optional(),
});
const words = (s: string) =>
  s.match(/\d+(?:\.\d+)+|[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? [];
function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return !sorted.length
    ? 0
    : sorted.length % 2
    ? sorted[i]
    : (sorted[i - 1] + sorted[i]) / 2;
}
function proseText(text: string) {
  const lines = text.replace(/\r/g, "").replace(
    /^---[ \t]*\n(?=[\w.-]+:[ \t\n])[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/,
    (match) => match.replace(/[^\n]/g, ""),
  ).split("\n");
  let fence = "", table = false;
  return lines.map((line, i) => {
    const mark = line.trimStart().match(/^(```+|~~~+)/)?.[0];
    if (fence) {
      if (mark?.startsWith(fence) && line.trim() === mark) fence = "";
      return "";
    }
    if (mark) {
      fence = mark;
      return "";
    }
    if (!line.includes("|")) table = false;
    else if (/^\s*\|?\s*:?-+:?\s*\|[\s:|-]+$/.test(lines[i + 1] ?? "")) {
      table = true;
    }
    if (table) return "";
    return line.replace(/!\[[^\]]*\]\([^)]+\)/g, "").replace(
      /\[([^\]]+)\]\([^)]+\)/g,
      "$1",
    ).replace(/https?:\/\/\S+/gi, ".").replace(/`[^`]*`/g, ".");
  }).join("\n");
}
function joinWraps(text: string) {
  return text.replace(/\n(?![ \t]*(?:[-*+] |\d+[.)] ))/g, " ");
}
/**
 * Measure English prose rhythm, paragraph lengths and repeated sentences.
 * Excludes Markdown headings and fenced backtick code from word counts.
 */
export function measure(text: string) {
  const blocks = proseText(text).split(/\n\s*\n/);
  const paragraphs: number[] = [], lengths: number[] = [];
  let headings = 0, bullets = 0, duplicates = 0;
  const seen = new Set<string>();
  const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
  for (const block of blocks) {
    const lines = block.split("\n").filter((line) => {
      if (/^\s*#{1,6}\s/.test(line)) {
        headings++;
        return false;
      }
      if (/^\s*([-*+]|\d+[.)])\s/.exec(line)?.[1].replace(/\d+/, "#")) {
        bullets++;
      }
      return true;
    });
    const body = joinWraps(lines.join("\n"));
    const count = words(body).length;
    if (count) paragraphs.push(count);
    for (const { segment } of segmenter.segment(body)) {
      const tokens = words(segment.toLowerCase());
      if (!tokens.length) continue;
      lengths.push(tokens.length);
      const key = tokens.join(" ");
      if (tokens.length >= 4 && seen.has(key)) duplicates++;
      seen.add(key);
    }
  }
  const total = paragraphs.reduce((a, b) => a + b, 0);
  const mean = total / (lengths.length || 1);
  return {
    words: total,
    sentences: lengths.length,
    paragraphs: paragraphs.length,
    medianSentenceWords: median(lengths),
    medianParagraphWords: median(paragraphs),
    sentenceStdDev: Math.round(
      Math.sqrt(
        lengths.reduce((sum, n) => sum + (n - mean) ** 2, 0) /
          (lengths.length || 1),
      ) * 10,
    ) / 10,
    headings,
    bullets,
    duplicates,
  };
}
const Repeat = z.object({
  count: z.number(),
  paragraphs: z.array(z.number()),
  closestGap: z.number(),
  firstWord: z.number(),
  wordCount: z.number(),
  phrase: z.string().optional(),
});
const normalize = (value: string) =>
  value.normalize("NFC").toLowerCase().replaceAll("’", "'");
const modifiers = new Set(
  "actually basically certainly clearly completely especially essentially extremely fairly finally generally highly likely literally mostly nearly obviously particularly potentially probably quickly really relatively simply slightly specifically typically ultimately usually"
    .split(" "),
);
type Hit = {
  paragraph: number;
  start: number;
  tokens: string[];
  offset: number;
  masked: Set<number>;
};
/**
 * Find recurring phrases under the selected editorial policy.
 * Positions are one-based. Matched text is omitted unless explicitly requested.
 */
export function repetitions(text: string, policy: z.infer<typeof Policy> = {}) {
  if (policy.checkRepetition === false) return [];
  const tokenize = (value: string) => words(normalize(value));
  const watch = new Set(
    (policy.watchPhrases ?? []).map((p) => tokenize(p).join(" ")).filter(
      Boolean,
    ),
  );
  const exempt = (policy.allowPhrases ?? []).map(tokenize).filter((tokens) =>
    tokens.length
  );
  const sizes = new Set([
    1,
    3,
    4,
    5,
    6,
    ...Array.from(watch, (p) => p.split(" ").length),
  ]);
  const index = new Map<string, Hit[]>();
  let paragraph = 0;
  const body = proseText(text);
  for (const block of body.split(/\n\s*\n/)) {
    const prose = block.replace(/^\s*#{1,6}\s.*$/gm, "").replace(
      /`[^`\n]+`/g,
      ".",
    ).replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    if (!words(prose).length) continue;
    paragraph++;
    let pos = 0;
    for (
      const part of prose.split(
        /(?<!\d)\.|\.(?!\d)|[!?;:。！？•]+|\n(?=\s*(?:[-*+] |\d+[.)] ))/u,
      )
    ) {
      const tokens = tokenize(part);
      // Suppress any window overlapping a complete allowed term.
      const masked = new Set<number>();
      for (const term of exempt) {
        tokens.forEach((word, i) => {
          if (
            word === term[0] && term.every((part, j) => part === tokens[i + j])
          ) {
            term.forEach((_, j) => masked.add(i + j));
          }
        });
      }
      for (let i = 0; i < tokens.length; i++) {
        for (const size of sizes) {
          if (i + size > tokens.length) continue;
          const window = tokens.slice(i, i + size);
          if (masked.size && window.some((_, j) => masked.has(i + j))) continue;
          const phrase = window.join(" ");
          const modifier = size === 1 && modifiers.has(phrase);
          if ((size < 3 || size > 6) && !modifier && !watch.has(phrase)) {
            continue;
          }
          const hits = index.get(phrase) ?? [];
          const prev = hits.at(-1);
          if (prev?.paragraph === paragraph && prev.start + size > pos + i) {
            continue;
          }
          hits.push({ paragraph, start: pos + i, tokens, offset: i, masked });
          index.set(phrase, hits);
        }
      }
      pos += tokens.length;
    }
  }
  const candidates = [];
  for (const [phrase, hits] of index) {
    if (hits.length < 2) continue;
    const gap = hits.slice(1).reduce(
      (min, h, i) => Math.min(min, h.paragraph - hits[i].paragraph),
      Infinity,
    );
    const size = phrase.split(" ").length;
    // Short runs occur frequently by chance. Require a cluster, while
    // retaining distinctive longer expressions across distant paragraphs.
    if (!watch.has(phrase)) {
      const nearby = gap <= (policy.paragraphGap ?? 2);
      if (size <= 3 && (hits.length < 3 || !nearby)) continue;
      if (size === 4 && hits.length < 3 && !nearby) continue;
    }
    candidates.push({ phrase, hits, gap, size });
  }
  candidates.sort((a, b) => b.size - a.size);
  // Join consecutive six-word windows only when every occurrence shifts
  // by the same offset. Keep a partial third occurrence as a distinct count.
  const selected: typeof candidates = [];
  for (const c of candidates) {
    if (!watch.has(c.phrase)) {
      const prior = selected.find((o) =>
        !watch.has(o.phrase) && o.hits.length === c.hits.length &&
        o.hits.every((h, i) =>
          h.paragraph === c.hits[i].paragraph &&
          h.start <= c.hits[i].start &&
          c.hits[i].start + c.size <= h.start + o.size
        )
      );
      if (prior) continue;
      if (c.size === 6) {
        const run = selected.find((o) =>
          o.size >= 6 && !watch.has(o.phrase) &&
          o.hits.length === c.hits.length &&
          o.hits.every((h, i) =>
            h.paragraph === c.hits[i].paragraph &&
            h.start + o.size - 5 === c.hits[i].start
          ) &&
          o.hits.every((h, i) =>
            !i || h.paragraph !== o.hits[i - 1].paragraph ||
            h.start - o.hits[i - 1].start > o.size
          )
        );
        if (run) {
          run.phrase += " " + c.phrase.split(" ").at(-1);
          run.size++;
          continue;
        }
      }
    }
    selected.push(c);
  }
  // A shorter prefix can have more occurrences than the complete run.
  for (const c of selected) {
    if (c.size < 6 || watch.has(c.phrase)) continue;
    const first = c.hits[0];
    let extra = 0;
    while (
      first.offset > extra && c.hits.every((h, i) => {
        const j = h.offset - extra - 1;
        return j >= 0 && !h.masked.has(j) &&
          h.tokens[j] === first.tokens[first.offset - extra - 1] &&
          (!i || h.paragraph !== c.hits[i - 1].paragraph ||
            h.start - c.hits[i - 1].start > c.size + extra);
      })
    ) extra++;
    if (extra) {
      c.phrase =
        first.tokens.slice(first.offset - extra, first.offset).join(" ") + " " +
        c.phrase;
      c.size += extra;
      for (const h of c.hits) h.start -= extra;
    }
  }
  return selected.filter((c) =>
    watch.has(c.phrase) ||
    !selected.some((o) =>
      o.size === c.size && o.hits.length > c.hits.length &&
      (o.phrase + " " + o.phrase).includes(c.phrase) &&
      c.hits.every((h) =>
        o.hits.some((a, i) =>
          a.paragraph === h.paragraph &&
          a.start < h.start && h.start < a.start + o.size &&
          o.hits[i + 1]?.paragraph === a.paragraph &&
          o.hits[i + 1].start === a.start + o.size
        )
      )
    )
  ).sort((a, b) => a.gap - b.gap || b.hits.length - a.hits.length)
    .map(({ phrase, hits, gap, size }) => ({
      count: hits.length,
      paragraphs: hits.map((h) => h.paragraph),
      closestGap: gap,
      firstWord: hits[0].start + 1,
      wordCount: size,
      ...(policy.includePhrases ? { phrase } : {}),
    }));
}

// Compare only signals present in the primary draft. Keep text out of
// reports unless the owner explicitly enables phrase disclosure.
function collection(texts: string[], policy: z.infer<typeof Policy>) {
  const findings: string[] = [];
  const watch = new Set(
    (policy.watchPhrases ?? []).map((t) => words(normalize(t)).join(" "))
      .filter(Boolean),
  );
  const allowed = (policy.allowPhrases ?? []).map((t) => words(normalize(t)))
    .filter((t) => t.length);
  const widths = new Set([3, ...Array.from(watch, (t) => t.split(" ").length)]);
  const seg = new Intl.Segmenter("en", { granularity: "sentence" });
  type Occurrence = { p: number; pos: number; i: number; tokens: string[] };
  const terms = new Map<string, Map<number, Occurrence[]>>();
  const structure = texts.map((text, d) => {
    let p = 0, first = 0, last = 0;
    // List labels and standalone Markdown links are not article sentences.
    const article = text.split("\n").filter((line) =>
      !/^\s*([-*+]|\d+[.)])\s/.exec(line)?.[1].replace(/\d+/, "#") &&
      !/^\s*\[[^\]]+\]\(.+\)\s*$/.test(line)
    ).join("\n");
    const blocks = proseText(article).split(/\n\s*\n/);
    for (const block of blocks) {
      const body = joinWraps(block.replace(/^\s*#{1,6}\s.*$/gm, ""));
      if (!words(body).length) continue;
      p++;
      let pos = 1;
      for (const { segment } of seg.segment(body)) {
        const tokens = words(normalize(segment));
        if (!tokens.length) continue;
        first ||= tokens.length;
        last = tokens.length;
        const masked = new Set<number>();
        for (let i = 0; i < tokens.length; i++) {
          for (const t of allowed) {
            if (t.every((v, j) => tokens[i + j] === v)) {
              t.forEach((_, j) => masked.add(i + j));
            }
          }
        }
        for (let i = 0; i < tokens.length; i++) {
          for (const width of widths) {
            if (i + width > tokens.length) continue;
            const run = tokens.slice(i, i + width);
            if (run.some((_, j) => masked.has(i + j))) continue;
            const key = run.join(" ");
            if (width !== 3 && !watch.has(key)) continue;
            if (d && !terms.has(key)) continue;
            const byDoc = terms.get(key) ?? new Map<number, Occurrence[]>();
            const hits = byDoc.get(d) ?? [];
            hits.push({ p, pos: pos + i, i, tokens });
            byDoc.set(d, hits);
            terms.set(key, byDoc);
          }
        }
        pos += tokens.length;
      }
    }
    return {
      first,
      last,
      ...measure(text),
      question: /^#\s+.*\?\s*$/m.test(text),
    };
  });
  const merged = new Set<string>();
  for (const [key, docs] of terms) {
    if (merged.has(key)) continue;
    const primary = docs.get(0)!;
    const opening = primary.find((h) => h.i === 0);
    const first = opening ?? primary[0];
    // Prefer the more widely shared continuation to a clipped prefix.
    if (!watch.has(key) && /^(?:at|in|on|for|to|of|by|the|a|an) /.test(key)) {
      const next = first.tokens.slice(first.i + 1, first.i + 4).join(" ");
      const continuation = terms.get(next);
      if (
        continuation && continuation.size > docs.size &&
        continuation.size >= 3 &&
        Array.from(docs).every(([d, hits]) =>
          hits.every((h) =>
            continuation.get(d)?.some((t) =>
              t.tokens === h.tokens && t.i === h.i + 1
            )
          )
        )
      ) continue;
    }
    const kind = watch.has(key)
      ? "watch phrase"
      : opening
      ? "sentence opening"
      : "phrase";
    if (docs.size < (kind === "phrase" ? 3 : 2)) continue;
    let phrase = key;
    // Extend only along an actual contiguous match in every participating
    // document. Keep independently recurring windows and watch terms.
    if (!watch.has(key)) {
      for (let end = first.i + 3; end < first.tokens.length; end++) {
        const next = first.tokens.slice(end - 2, end + 1).join(" ");
        const peers = terms.get(next);
        if (
          !peers || peers.size !== docs.size || watch.has(next) ||
          merged.has(next) || next === key
        ) break;
        const offset = end - first.i - 2;
        if (
          !Array.from(docs).every(([d, hits]) => {
            const adjacent = peers.get(d);
            return adjacent?.length === hits.length &&
              hits.every((h, j) =>
                adjacent[j].tokens === h.tokens &&
                adjacent[j].i === h.i + offset
              );
          })
        ) break;
        merged.add(next);
        phrase += " " + first.tokens[end];
      }
      if (!opening && / (a|an|the)$/.test(phrase)) continue;
    }
    findings.push(
      "Shared " + kind + (policy.includePhrases ? " " + phrase : "") +
        " across " + docs.size + " drafts at paragraph " + first.p + ", word " +
        first.pos,
    );
  }
  if (texts.length >= 3) {
    const [base, ...peers] = structure;
    for (
      const key of [
        "sentenceStdDev",
        "medianParagraphWords",
        "first",
        "last",
      ] as const
    ) {
      findings.push(
        key + " (primary vs peer median): " + base[key] + " vs " +
          median(peers.map((x) => x[key])) +
          (key === "first" || key === "last" ? " words in sentence" : "") +
          " (descriptive only)",
      );
    }
    if (base.question && structure.filter((x) => x.question).length >= 3) {
      findings.push("Question headlines recur in this collection");
    }
    if (
      base.last > 0 && base.last <= 12 &&
      structure.filter((x) => x.last > 0 && x.last <= 12).length >= 3
    ) findings.push("Several drafts end with a sentence of 12 words or fewer");
    if (structure.filter((x) => x.headings === base.headings).length >= 3) {
      findings.push("Several drafts share a heading count of " + base.headings);
    }
  }
  return findings;
}

const Stats = z.object({
  words: z.number(),
  sentences: z.number(),
  paragraphs: z.number(),
  medianSentenceWords: z.number(),
  medianParagraphWords: z.number(),
  sentenceStdDev: z.number(),
  headings: z.number(),
  bullets: z.number(),
  duplicates: z.number(),
});
const Style = z.object({
  sentences: z.number(),
  words: z.number(),
  shortPercent: z.number(),
  longPercent: z.number(),
  medianWords: z.number(),
  spread: z.number(),
  connectorsPer1000: z.number(),
  qualifiersPer1000: z.number(),
  questionRun: z.number(),
  commandRun: z.number(),
});
type Style = z.infer<typeof Style>;
// Median of document-level measurements, weighted by observed exposure.
// Averaging the two central ranks keeps even splits symmetric.
function weightedMedian(refs: Style[], key: keyof Style) {
  const sorted = [...refs].sort((a, b) => a[key] - b[key]);
  const weight = (r: Style) => key.endsWith("Per1000") ? r.words : r.sentences;
  const n = sorted.reduce((v, r) => v + weight(r), 0);
  function at(rank: number) {
    for (const r of sorted) {
      rank -= weight(r);
      if (rank < 0) return r[key];
    }
    throw Error("Empty reference distribution");
  }
  return (at(Math.floor((n - 1) / 2)) + at(Math.floor(n / 2))) / 2;
}
const RoleEvidence = z.object({
  role: z.string(),
  paragraphs: z.array(z.number()),
  draft: Style,
  sources: z.array(
    z.object({ name: z.string(), provenance: z.string(), metrics: Style }),
  ),
});
const ExpressionEvidence = z.object({
  index: z.number(),
  sources: z.array(z.string()),
  draftCount: z.number(),
  previousCount: z.number().optional(),
});
const Fidelity = z.object({
  contexts: z.array(RoleEvidence).optional(),
  expressions: z.array(ExpressionEvidence).optional(),
  draft: Style,
  previous: Style.optional(),
  sources: z.array(
    z.object({
      name: z.string(),
      provenance: z.string(),
      eligible: z.boolean(),
      reason: z.enum(["rejected", "scope", "unapproved", "provenance", "empty"])
        .optional(),
      metrics: Style.optional(),
    }),
  ),
  observations: z.array(z.string()),
});
function style(text: string, config: z.infer<typeof FidelityPolicy>): Style {
  const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
  const lengths: number[] = [];
  let questions = 0,
    commands = 0,
    questionRun = 0,
    commandRun = 0,
    links = 0,
    qualifiers = 0;
  const terms = (values: string[]) =>
    Array.from(
      new Set(values.map((v) => words(normalize(v)).join(" ")).filter(Boolean)),
      (v) => v.split(" "),
    ).sort((a, b) => b.length - a.length);
  const openings = terms(config.commands),
    joins = terms(config.connectors),
    fillers = terms(config.qualifiers);
  for (const { body } of authorBlocks(text)) {
    for (const { segment } of segmenter.segment(body)) {
      const tokens = words(normalize(segment));
      if (!tokens.length) continue;
      lengths.push(tokens.length);
      const matches = (parts: string[], i: number) =>
        parts.every((v, j) => tokens[i + j] === v);
      const count = (values: string[][], start: number) => {
        let n = 0;
        for (let i = start; i < tokens.length; i++) {
          const hit = values.find((t) => matches(t, i));
          if (hit) {
            n++;
            i += hit.length - 1;
          }
        }
        return n;
      };
      links += count(joins, 1);
      qualifiers += count(fillers, 0);
      questions = /\?["'”’)]*\s*$/.test(segment) ? questions + 1 : 0;
      commands = openings.some((t) => matches(t, 0)) ? commands + 1 : 0;
      questionRun = Math.max(questionRun, questions);
      commandRun = Math.max(commandRun, commands);
    }
  }
  const sentences = lengths.length,
    total = lengths.reduce((s, v) => s + v, 0),
    mean = total / (sentences || 1);
  const round = (v: number) => Math.round(v * 10) / 10;
  const pct = (n: number) => round(n * 100 / (sentences || 1));
  return {
    sentences,
    words: total,
    medianWords: median(lengths),
    spread: round(
      Math.sqrt(
        lengths.reduce((s, v) => s + (v - mean) ** 2, 0) / (sentences || 1),
      ),
    ),
    shortPercent: pct(lengths.filter((n) => n <= config.shortWords).length),
    longPercent: pct(lengths.filter((n) => n > config.longWords).length),
    connectorsPer1000: round(links * 1000 / (total || 1)),
    qualifiersPer1000: round(qualifiers * 1000 / (total || 1)),
    questionRun,
    commandRun,
  };
}
// Use supplied roles only. Guessing purpose from sentence length would
// reward the very rhythm the review is supposed to evaluate.
function authorBlocks(text: string) {
  const result: { body: string; paragraph: number }[] = [];
  let paragraph = 0;
  for (const raw of proseText(text).split(/\n\s*\n/)) {
    const block = raw.replace(/^\s*#{1,6}\s.*$/gm, "");
    if (!words(block).length) continue;
    paragraph++;
    const lines = block.trim().split("\n");
    const marker = (line: string) =>
      /^\s*([-*+]|\d+[.)])\s/.exec(line)?.[1].replace(/\d+/, "#");
    const start = lines.findIndex((line, i) =>
      marker(line) &&
      (i === 0 || /:\s*$/.test(lines[i - 1]) ||
        marker(line) === marker(lines[i + 1] ?? ""))
    );
    if (start >= 0) lines.splice(start);
    const body = lines.filter((l) => !/^\s*>/.test(l)).join(" ");
    if (words(body).length) result.push({ body, paragraph });
  }
  return result;
}
function excerpt(
  content: string,
  span: { start: number; end: number } | undefined,
  name: string,
) {
  if (!span) return content;
  const lines = proseText(content).split("\n");
  if (span.start > span.end || span.end > lines.length) {
    throw Error("Invalid sample line range for " + name);
  }
  return lines.slice(span.start - 1, span.end).join("\n");
}
function passages(text: string, roles: string[], label: string) {
  const parsed = authorBlocks(text);
  const blocks = parsed.map((b) => b.body);
  if (roles.length && blocks.length !== roles.length) {
    throw Error(
      "Paragraph role count mismatch for " + label + " (expected " +
        blocks.length + ", received " + roles.length + "; counted paragraphs " +
        parsed.map((b) => b.paragraph).join(", ") + ")",
    );
  }
  const groups = new Map<string, { paragraphs: number[]; text: string[] }>();
  roles.forEach((role, i) => {
    if (!role) return;
    const group = groups.get(role) ?? { paragraphs: [], text: [] };
    group.paragraphs.push(parsed[i].paragraph);
    group.text.push(blocks[i]);
    groups.set(role, group);
  });
  return { blocks, groups };
}
function expressionCount(blocks: string[], value: string) {
  const target = words(normalize(value));
  if (!target.length) return 0;
  let n = 0;
  for (const block of blocks) {
    for (
      const { segment } of new Intl.Segmenter("en", { granularity: "sentence" })
        .segment(joinWraps(block))
    ) {
      const tokens = words(normalize(segment));
      for (let i = 0; i < tokens.length; i++) {
        if (target.every((t, j) => tokens[i + j] === t)) {
          n++;
          i += target.length - 1;
        }
      }
    }
  }
  return n;
}
const Result = z.object({
  fidelity: Fidelity.optional(),
  mode: ReviewInput.shape.mode,
  policy: Policy,
  hiddenCounts: z.record(z.string(), z.number()).optional(),
  draft: Stats,
  samples: z.array(z.object({ name: z.string(), stats: Stats })),
  findings: z.array(z.string()),
  repetitions: z.array(Repeat).optional(),
});

const TierSchema = z.object({
  editorialPolicy: Policy.optional(),
  name: z.string(),
  description: z.string(),
  register: z.string().optional(),
}).passthrough();

const AudienceSchema = z.object({
  editorialPolicy: Policy.optional(),
  name: z.string(),
  readingFor: z.string(),
  depthLevel: z.string(),
  guidance: z.string(),
}).passthrough();

const DocumentTypeSchema = z.object({
  editorialPolicy: Policy.optional(),
  name: z.string(),
  defaultTier: z.string(),
  structure: z.string(),
}).passthrough();

// Anti-patterns are wrong/right pairs. These turn out to be more effective than
// abstract rules about tone and style, because the AI can pattern-match against
// concrete examples of what not to do. If you only populate one section of the
// voice profile, make it this one.
const AntiPatternSchema = z.object({
  name: z.string(),
  description: z.string(),
  wrong: z.string(),
  right: z.string(),
  explanation: z.string(),
}).passthrough();

const ReferenceMetadata = z.object({
  paragraphRoles: Roles.optional(),
  sampleLines: z.object({
    start: z.number().int().positive(),
    end: z.number().int().positive(),
  }).strict().optional(),
  authorship: z.string().optional(),
  provenance: z.enum([
    "original",
    "conversation",
    "assisted",
    "generated",
    "unknown",
  ]).optional(),
  sourceType: z.string().optional(),
  tier: z.string().optional(),
  audience: z.string().optional(),
  intent: z.string().optional(),
  approved: z.boolean().optional(),
  referencePriority: z.enum(["low", "normal", "high"]).optional(),
}).strict();

const Source = z.enum(["conversation", "document", "correction"]);
const Learning = z.object({
  enabled: z.boolean(),
  sources: z.array(Source),
  storeEditPairs: z.boolean().default(false),
}).strict();
const Id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const Text = z.string().trim().min(1);
const Evidence = z.object({ source: Source, evidenceId: Id }).strict();
const Proposal = Evidence.extend({
  name: Id,
  kind: z.enum(["observation", "vocabulary", "correction"]),
  guidance: Text,
  mode: z.enum(["conversation", "document"]),
  tier: Text.optional(),
  expression: Text.optional(),
  edit: z.object({ original: Text, revision: Text }).strict().optional(),
}).strict();
function approvalText(raw: string) {
  return raw.replace(/[\r\n\u2028\u2029]+/g, " ").replace(
    /[“”]/g,
    (c) => c === "“" ? "\\u201c" : "\\u201d",
  );
}
const Entry = Proposal.omit({ source: true, evidenceId: true }).extend({
  promptText: z.string().optional(),
  status: z.enum(["observed", "reinforced", "approved", "retired"]),
  evidence: z.array(Evidence),
  revision: z.number().int().positive(),
});
const Ledger = z.object({ entries: z.array(Entry) });
const Decision = z.object({
  name: Id,
  revision: z.number().int().positive(),
  action: z.enum(["reinforce", "approve", "retire"]),
  evidence: Evidence.optional(),
});
type Context = {
  globalArgs: z.infer<typeof VoiceGlobalArgsSchema>;
  readResource: (name: string) => Promise<unknown>;
  writeResource: (
    spec: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<unknown>;
};
async function ledger(context: Pick<Context, "readResource">) {
  const data = await context.readResource("learning-log");
  return Ledger.parse(data ?? { entries: [] });
}
function requireSource(context: Context, source: z.infer<typeof Source>) {
  const settings = context.globalArgs.learning;
  if (!settings?.enabled || !settings.sources.includes(source)) {
    throw Error("Learning disabled for this source");
  }
}
async function save(context: Context, entries: z.infer<typeof Entry>[]) {
  return {
    dataHandles: [
      await context.writeResource(
        "learning",
        "learning-log",
        Ledger.parse({ entries }),
      ),
    ],
  };
}
const Guidance = Entry.pick({
  name: true,
  kind: true,
  mode: true,
  tier: true,
  expression: true,
  guidance: true,
}).strip();
async function approved(context: Context) {
  const settings = context.globalArgs.learning;
  if (!settings?.enabled) return [];
  const { entries } = await ledger(context);
  return entries.filter((e) =>
    e.status === "approved" &&
    e.evidence.every((x) => settings.sources.includes(x.source))
  ).map((e) => Guidance.parse(e));
}
const Candidate = z.object({ source: Text, text: Text }).strict();
const Compare = z.object({
  name: Id,
  candidates: z.array(Candidate).min(2).max(26),
});
const Ballot = z.object({
  options: z.array(z.object({ label: Text, text: Text })),
});
const Key = z.object({ sources: z.array(Text) });
const Vote = z.object({
  name: Id,
  label: z.string().regex(/^[A-Z]$/),
  notes: Text.optional(),
});
const Outcome = Vote.extend({ winner: Text, sources: z.array(Text) });

const VoiceGlobalArgsSchema = z.object({
  learning: Learning.optional(),
  editorialEconomy: Economy.optional(),
  organizationName: z.string().optional(),
  individualName: z.string().optional(),
  voiceIdentity: z.string(),
  tiers: z.array(TierSchema),
  proseRules: z.string(),
  positioningFramework: z.string().optional(),
  documentTypes: z.array(DocumentTypeSchema),
  audiences: z.array(AudienceSchema),
  antiPatterns: z.array(AntiPatternSchema).optional().default([]),
  killList: z.array(z.string()).optional().default([]),
});

const VoiceProfileSchema = z.object({
  learning: Learning.optional(),
  editorialEconomy: Economy.optional(),
  organizationName: z.string().optional(),
  individualName: z.string().optional(),
  voiceIdentity: z.string(),
  tiers: z.array(TierSchema),
  proseRules: z.string(),
  positioningFramework: z.string().optional(),
  documentTypes: z.array(DocumentTypeSchema),
  audiences: z.array(AudienceSchema),
  antiPatterns: z.array(AntiPatternSchema),
  killList: z.array(z.string()),
}).passthrough();

/**
 * `@dougschaefer/writing-voice` model — captures an author's or organization's
 * documented writing voice as a structured, queryable profile.
 * The profile encodes tone tiers, target audiences, document-type
 * templates, anti-patterns, and a kill list of banned terms. Get
 * returns the full profile for use as upstream context to any
 * AI-generation step. Reference document handling allows
 * pattern-matched lookups for canonical examples (proposals, SOWs,
 * incident reports) so generated documents inherit not just the
 * tone but the structural conventions of past good work.
 */
export const model = {
  type: "@dougschaefer/writing-voice",
  version: "2026.12.28.8",
  globalArguments: VoiceGlobalArgsSchema,
  resources: {
    learning: {
      description: "Voice learning data",
      schema: Ledger,
      lifetime: "infinite",
      garbageCollection: 3,
    },
    guidance: {
      description: "Voice guidance data",
      schema: z.object({ entries: z.array(Guidance) }),
      lifetime: "infinite",
      garbageCollection: 3,
    },
    ballot: {
      description: "Voice ballot data",
      schema: Ballot,
      lifetime: "infinite",
      garbageCollection: 3,
    },
    key: {
      description: "Voice key data",
      schema: Key,
      lifetime: "infinite",
      garbageCollection: 3,
    },
    result: {
      description: "Voice result data",
      schema: Outcome,
      lifetime: "infinite",
      garbageCollection: 3,
    },

    review: {
      description: "Editorial review metrics",
      schema: Result,
      lifetime: "infinite",
      garbageCollection: 3,
    },
    profile: {
      description: "Voice profile",
      schema: VoiceProfileSchema,
      lifetime: "infinite",
      garbageCollection: 5,
    },
    // Reference docs get their own resource spec because they version
    // independently from the profile. You might update the voice identity
    // weekly but your reference examples are stable for months, and you don't
    // want a profile update to cycle out a perfectly good writing sample.
    reference: {
      description: "Reference document for voice pattern-matching",
      schema: z.object({
        name: z.string(),
        content: z.string(),
        metadata: ReferenceMetadata.optional(),
      }).passthrough(),
      lifetime: "infinite",
      garbageCollection: 3,
    },
    // Anti-patterns live in their own resource so they can accumulate
    // independently of both the profile and reference docs.
    "anti-pattern": {
      description:
        "Stored anti-pattern (wrong/right pair) for voice enforcement",
      schema: AntiPatternSchema,
      lifetime: "infinite",
      garbageCollection: 3,
    },
  },
  methods: {
    "propose": {
      description: "Record a proposed preference for later human review.",
      arguments: z.object({ proposal: Proposal }),
      execute: async (
        { proposal }: { proposal: z.infer<typeof Proposal> },
        context: Context,
      ) => {
        const { source, evidenceId, ...item } = Proposal.parse(proposal);
        // Keep proposal text on a single line in manual review prompts.
        item.guidance = item.guidance.replace(/[\r\n\u2028\u2029]+/g, " ");
        if (item.expression) {
          item.expression = item.expression.replace(
            /[\r\n\u2028\u2029]+/g,
            " ",
          );
        }
        requireSource(context, source);
        if (
          item.tier &&
          !context.globalArgs.tiers.some((t) => t.name === item.tier)
        ) throw Error("Unknown tier");
        if ((item.kind === "vocabulary") !== !!item.expression) {
          throw Error("Only vocabulary requires an expression");
        }
        if ((item.kind === "correction") !== (source === "correction")) {
          throw Error("Corrections require correction evidence");
        }
        if (
          item.edit &&
          (item.kind !== "correction" ||
            !context.globalArgs.learning?.storeEditPairs ||
            item.edit.original === item.edit.revision)
        ) throw Error("Edit pair disabled or invalid");
        const { entries } = await ledger(context);
        if (entries.some((e) => e.name === item.name)) {
          throw Error(
            "Name already used. Reinforce the existing observation or use a new name.",
          );
        }
        entries.push({
          ...item,
          promptText: approvalText(
            [item.expression ?? "", item.guidance].join(" | "),
          ),
          evidence: [{ source, evidenceId }],
          revision: 1,
          status: "observed",
        });
        return save(context, entries);
      },
    },
    "check-preference": {
      description: "Verify that a pending preference revision can be reviewed.",
      arguments: Decision.pick({ name: true, revision: true }),
      execute: async (
        args: { name: string; revision: number },
        context: Context,
      ) => {
        const item = (await ledger(context)).entries.find((e) =>
          e.name === args.name
        );
        if (
          !item || item.revision !== args.revision ||
          !["observed", "reinforced"].includes(item.status)
        ) throw Error("Missing, stale or inactive preference");
        for (const e of item.evidence) requireSource(context, e.source);
        const raw = [item.expression ?? "", item.guidance].join(" | ");
        if ((item.promptText ?? raw) !== approvalText(raw)) {
          throw Error(
            "Unsafe or stale prompt text. Retire and re-propose this preference.",
          );
        }
        return { dataHandles: [] };
      },
    },
    "decide": {
      description:
        "Reinforce, explicitly approve or retire a specific revision.",
      arguments: Decision,
      execute: async (args: z.infer<typeof Decision>, context: Context) => {
        const { entries } = await ledger(context);
        const item = entries.find((e) => e.name === args.name);
        if (
          !item || item.revision !== args.revision || item.status === "retired"
        ) throw Error("Missing, stale or retired preference");
        if (args.action !== "reinforce" && args.evidence) {
          throw Error("Unexpected evidence");
        }
        if (args.action === "retire") item.status = "retired";
        else {
          for (const e of item.evidence) requireSource(context, e.source);
          if (args.action === "approve") {
            if (item.status === "approved") throw Error("Already approved");
            item.status = "approved";
          } else {
            const evidence = args.evidence;
            if (
              !evidence ||
              item.evidence.some((e) => e.evidenceId === evidence.evidenceId)
            ) throw Error("Independent evidence required");
            requireSource(context, evidence.source);
            item.evidence.push(evidence);
            if (item.status !== "approved") item.status = "reinforced";
          }
        }
        item.revision++;
        return save(context, entries);
      },
    },
    "guidance": {
      description:
        "Return only approved preferences from currently enabled sources.",
      arguments: z.object({}),
      execute: async (_args: Record<string, never>, context: Context) => ({
        dataHandles: [
          await context.writeResource("guidance", "approved-guidance", {
            entries: await approved(context),
          }),
        ],
      }),
    },
    "compare": {
      description:
        "Shuffle supplied candidates for a blind review. Share only the ballot.",
      arguments: Compare,
      execute: async (args: z.infer<typeof Compare>, context: Context) => {
        const { name, candidates } = Compare.parse(args);
        for (const field of ["source", "text"] as const) {
          if (
            new Set(candidates.map((c) => c[field])).size !== candidates.length
          ) throw Error("Use distinct sources and drafts");
        }
        if (await context.readResource("key-" + name)) {
          throw Error("Comparison name already used");
        }
        for (let i = candidates.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
        }
        const key = await context.writeResource("key", "key-" + name, {
          sources: candidates.map((c) => c.source),
        });
        const ballot = await context.writeResource("ballot", "ballot-" + name, {
          options: candidates.map((c, i) => ({
            label: String.fromCharCode(65 + i),
            text: c.text,
          })),
        });
        return { dataHandles: [key, ballot] };
      },
    },
    "vote": {
      description:
        "Record the reviewer choice once and reveal sources in ballot order.",
      arguments: Vote,
      execute: async (args: z.infer<typeof Vote>, context: Context) => {
        const { sources } = Key.parse(
          await context.readResource("key-" + args.name),
        );
        const winner = sources[args.label.charCodeAt(0) - 65];
        if (
          !winner || !await context.readResource("ballot-" + args.name) ||
          await context.readResource("result-" + args.name)
        ) throw Error("Invalid ballot or already decided");
        return {
          dataHandles: [
            await context.writeResource("result", "result-" + args.name, {
              ...args,
              winner,
              sources,
            }),
          ],
        };
      },
    },

    "review": {
      description:
        "Measure a draft against selected references and return editorial guidance.",
      arguments: ReviewInput,
      execute: async (args: z.infer<typeof ReviewInput>, context: {
        globalArgs: z.infer<typeof VoiceGlobalArgsSchema>;
        readResource: (name: string) => Promise<unknown>;
        writeResource: (
          s: string,
          n: string,
          d: Record<string, unknown>,
        ) => Promise<unknown>;
      }) => {
        const g = context.globalArgs;
        const doc = g.documentTypes.find((d) => d.name === args.documentType);
        const tier = args.tier || doc?.defaultTier;
        if (args.documentType && !doc) throw Error("Unknown document type");
        if (tier && !g.tiers.some((t) => t.name === tier)) {
          throw Error("Unknown tier");
        }
        if (
          args.audience && !g.audiences.some((a) => a.name === args.audience)
        ) throw Error("Unknown audience");
        const policy = {
          ...g.editorialEconomy?.defaults,
          ...g.editorialEconomy?.[args.mode],
          ...g.tiers.find((t) => t.name === tier)?.editorialPolicy,
          ...doc?.editorialPolicy,
          ...g.audiences.find((a) => a.name === args.audience)?.editorialPolicy,
        };
        const draft = measure(args.draft);
        const samples = [];
        const cfg = policy.fidelity;
        const fidelity: z.infer<typeof Fidelity> | undefined = cfg
          ? {
            draft: style(args.draft, cfg),
            previous: args.previousDraft?.trim()
              ? style(args.previousDraft, cfg)
              : undefined,
            sources: [],
            observations: [],
          }
          : undefined;
        if (args.paragraphRoles.length && !cfg) {
          throw Error("Paragraph roles require fidelity settings");
        }
        if (cfg && fidelity) {
          const draft = passages(args.draft, args.paragraphRoles, "draft");
          const prior = fidelity.previous && args.previousDraft
            ? passages(args.previousDraft, [], "previous").blocks
            : undefined;
          fidelity.contexts = Array.from(
            draft.groups,
            ([role, part]) => ({
              role,
              paragraphs: part.paragraphs,
              draft: style(part.text.join("\n\n"), cfg),
              sources: [],
            }),
          );
          fidelity.expressions = cfg.expressions.map((term, index) => ({
            index: index + 1,
            sources: [],
            draftCount: expressionCount(draft.blocks, term),
            previousCount: prior ? expressionCount(prior, term) : undefined,
          }));
        }
        const findings: string[] = [];
        const clean = normalize(proseText(args.draft)).replace(/\s+/g, " ");
        const pattern = (value: string, annotated = false) => {
          if (annotated) {
            value = value.replace(/\s+\([^()]+\)\s*$/, "").replace(
              /\b[XYZ]\b/g,
              "\u0000",
            );
          }
          const needle = normalize(value.trim()).replace(/\s+/g, " ");
          if (!needle) return undefined;
          return new RegExp(
            "(?<![\\p{L}\\p{N}])" +
              needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(
                "\u0000",
                "[^.!?]{1,80}?",
              ) +
              "(?![\\p{L}\\p{N}])",
            "u",
          );
        };
        const contains = (value: string, annotated = false, target = clean) =>
          pattern(value, annotated)?.test(target) ?? false;
        const excluded = [
          ...g.killList.map((t) => pattern(t, true)),
          ...g.antiPatterns.map((t) => pattern(t.wrong)),
        ];
        const permittedPrevious = authorBlocks(args.previousDraft ?? "").map(
          ({ body }) => {
            const raw = normalize(body).replace(/\s+/g, " ");
            const chars = raw.split("");
            for (const rule of excluded) {
              if (!rule) continue;
              for (const hit of raw.matchAll(new RegExp(rule.source, "gu"))) {
                chars.fill(".", hit.index, hit.index + hit[0].length);
              }
            }
            return chars.join("");
          },
        );
        g.killList.forEach((phrase, i) => {
          if (contains(phrase, true)) {
            findings.push("Remove killList entry " + (i + 1));
          }
        });
        g.antiPatterns.forEach((entry, i) => {
          if (contains(entry.wrong)) {
            findings.push("Rewrite antiPatterns entry " + (i + 1));
          }
        });
        if (
          /\b(?:not (?:just|only)|\w+n't just)\b[^.!?]{1,160}\b(?:it's|but|we)\b/
            .test(clean)
        ) {
          findings.push("Check formulaic contrast");
        }
        if (policy.checkRepetition !== false) {
          const starts = new Map<string, number>();
          for (
            const { segment } of new Intl.Segmenter("en", {
              granularity: "sentence",
            }).segment(joinWraps(proseText(args.draft)))
          ) {
            const opener = words(normalize(segment))[0];
            if (
              opener &&
              (!/^(?:the|a|an|this|that|these|those|some|each|every)$/.test(
                opener,
              ) || policy.watchPhrases?.some((t) => normalize(t) === opener))
            ) starts.set(opener, (starts.get(opener) ?? 0) + 1);
          }
          for (const [word, n] of starts) {
            if (n >= 3 && n >= draft.sentences * .15) {
              findings.push(
                "Repeated sentence opener" +
                  (policy.includePhrases ? " " + word : "") + " (" + n +
                  " uses)",
              );
            }
          }
        }
        for (const name of new Set(args.references)) {
          const raw = await context.readResource("reference-" + name);
          if (raw == null) throw Error("Missing reference: " + name);
          const ref = z.object({
            content: z.string(),
            metadata: ReferenceMetadata.optional(),
          }).parse(raw);
          const m = ref.metadata;
          if (
            m?.approved === false || (m?.tier && m.tier !== tier) ||
            (m?.audience && m.audience !== args.audience) ||
            (m?.intent && m.intent !== args.intent)
          ) {
            fidelity?.sources.push({
              name,
              provenance: m?.provenance ?? "unknown",
              eligible: false,
              reason: m?.approved === false ? "rejected" : "scope",
            });
            continue;
          }
          const text = excerpt(ref.content, m?.sampleLines, name);
          const stats = measure(text);
          if (stats.words) samples.push({ name, stats });
          if (cfg && fidelity) {
            const provenance = m?.provenance ?? "unknown";
            const metrics = style(text, cfg);
            const eligible = m?.approved === true &&
              (provenance === "original" || provenance === "conversation") &&
              metrics.words > 0;
            fidelity.sources.push({
              name,
              provenance,
              eligible,
              reason: eligible
                ? undefined
                : m?.approved !== true
                ? "unapproved"
                : provenance !== "original" && provenance !== "conversation"
                ? "provenance"
                : "empty",
              metrics: eligible ? metrics : undefined,
            });
            if (!eligible) continue;
            const parts = passages(
              text,
              args.paragraphRoles.length ? m?.paragraphRoles ?? [] : [],
              name,
            );
            for (const ctx of fidelity.contexts ?? []) {
              const part = parts.groups.get(ctx.role);
              if (part) {
                ctx.sources.push({
                  name,
                  provenance,
                  metrics: style(part.text.join("\n\n"), cfg),
                });
              }
            }
            for (const exp of fidelity.expressions ?? []) {
              if (
                expressionCount(parts.blocks, cfg.expressions[exp.index - 1])
              ) exp.sources.push(name);
            }
            const sample = normalize(parts.blocks.join(" ")).replace(
              /\s+/g,
              " ",
            );
            g.killList.forEach((term, i) => {
              if (contains(term, true, sample)) {
                fidelity.observations.push(
                  "Possible conflict with killList entry " + (i + 1) + " in " +
                    name + ". Keep the rule pending owner review.",
                );
              }
            });
          }
        }
        if (policy.maxWords && draft.words > policy.maxWords) {
          findings.push(
            "Over word budget by " + (draft.words - policy.maxWords),
          );
        }
        if (policy.headings === "avoid" && draft.headings) {
          findings.push("Review headings");
        }
        if (policy.lists === "avoid" && draft.bullets) {
          findings.push("Review lists");
        }
        if (draft.duplicates) {
          findings.push("Check repeated sentences for intentional emphasis");
        }
        if (args.references.length && !samples.length) {
          findings.push("No eligible reference samples for this review");
        }
        if (samples.length) {
          for (
            const key of [
              "medianSentenceWords",
              "medianParagraphWords",
              "sentenceStdDev",
            ] as const
          ) {
            const typical = median(samples.map((s) => s.stats[key]));
            if (typical !== undefined && draft.sentences) {
              findings.push(
                key + ": " + draft[key] + " vs sample median " + typical +
                  " (descriptive only)",
              );
            }
          }
        }
        if (args.relatedDrafts.length && policy.checkRepetition !== false) {
          findings.push(
            ...collection([args.draft, ...args.relatedDrafts], policy),
          );
        }
        const repeats = repetitions(args.draft, policy);
        if (repeats.length) {
          findings.push(
            "Review recurring wording at the indicated paragraphs for deliberate emphasis or necessary terminology.",
          );
        }
        if (fidelity) {
          const { draft: now, previous, observations, sources } = fidelity;
          const dominance = (label: string, refs: Style[]) => {
            if (refs.length < 3) return false;
            let dominated = false;
            for (const metric of ["words", "sentences"] as const) {
              const weights = refs.map((r) => r[metric]);
              const share = Math.max(...weights) /
                weights.reduce((a, b) => a + b, 0);
              if (share > 0.4) {
                dominated = true;
                observations.push(
                  label + ": one source accounts for " +
                    (share * 100).toFixed(1) + "% of " + metric +
                    ". Treat as provisional, not a target.",
                );
              }
            }
            return dominated;
          };
          for (const [i, ctx] of (fidelity.contexts ?? []).entries()) {
            if (!policy.includePhrases) ctx.role = "role " + (i + 1);
            if (!ctx.sources.length) {
              observations.push("No matching reference for " + ctx.role);
            }
            for (const origin of ["original", "conversation"]) {
              const refs = ctx.sources.filter((r) => r.provenance === origin)
                .map((r) => r.metrics);
              if (!refs.length) continue;
              const sentences = refs.reduce((n, r) => n + r.sentences, 0);
              if (refs.length < 2 || sentences < 10) {
                observations.push(
                  "Provisional " + ctx.role + " (" + origin + "): " +
                    refs.length + " document(s), " + sentences +
                    " sentence(s). Do not transfer register automatically.",
                );
              }
              if (refs.length > 1) {
                dominance(ctx.role + " (" + origin + ")", refs);
              }
            }
          }
          for (const exp of fidelity.expressions ?? []) {
            if (exp.sources.length && exp.previousCount && !exp.draftCount) {
              const term = normalize(cfg!.expressions[exp.index - 1]).replace(
                /\s+/g,
                " ",
              );
              if (
                !expressionCount(permittedPrevious, term) ||
                g.killList.some((t) => contains(t, true, term)) ||
                g.antiPatterns.some((t) => contains(t.wrong, false, term))
              ) continue;
              if (
                expressionCount(
                  proseText(args.draft).split(/\n/).filter((l) =>
                    !/^\s*>/.test(l)
                  ),
                  term,
                )
              ) continue;
              observations.push(
                "Expression " + exp.index + " disappeared despite support in " +
                  exp.sources.length +
                  " sample(s). Check whether the edit improved clarity or accuracy.",
              );
            }
          }
          if (!previous?.words) {
            observations.push(
              "No previous draft prose. Edit comparison skipped.",
            );
          }
          if (!now.words) {
            observations.push(
              "No current draft prose. Edit comparison skipped.",
            );
          }
          if (!sources.some((s) => s.eligible)) {
            observations.push(
              "No approved human baseline. Do not infer authorship.",
            );
          }
          for (const group of ["original", "conversation"]) {
            const refs = sources.flatMap((s) =>
              s.provenance === group && s.metrics ? [s.metrics] : []
            );
            if (!refs.length) continue;
            const dominated = dominance(group, refs);
            if (
              refs.length < 2 || refs.reduce((n, r) => n + r.sentences, 0) < 20
            ) {
              observations.push(
                "Limited " + group +
                  " evidence. Treat differences as provisional.",
              );
            }
            for (const key of ["questionRun", "commandRun"] as const) {
              const usual = weightedMedian(refs, key);
              if (now[key] >= 2 && now[key] > usual) {
                observations.push(
                  group + " " + key + " " + now[key] +
                    " exceeds weighted reference median " + usual +
                    ". Review in context.",
                );
              }
            }
            if (!previous?.words || !now.words) continue;
            for (
              const key of [
                "medianWords",
                "shortPercent",
                "longPercent",
                "spread",
                "connectorsPer1000",
                "qualifiersPer1000",
              ] as const
            ) {
              const typical = weightedMedian(refs, key);
              if (
                Math.abs(now[key] - typical) > Math.abs(previous[key] - typical)
              ) {
                observations.push(
                  group + " " + key +
                    (now[key] > previous[key] ? " rose from " : " fell from ") +
                    previous[key] + " to " +
                    now[key] + " (weighted reference median " + typical +
                    (dominated ? ", provisional" : "") +
                    "). Check whether this change was intentional.",
                );
              }
            }
          }
        }
        const safePolicy = { ...policy };
        const hiddenCounts: Record<string, number> = {};
        if (!policy.includePhrases) {
          for (const key of ["allowPhrases", "watchPhrases"] as const) {
            if (policy[key]) hiddenCounts[key] = policy[key].length;
            delete safePolicy[key];
          }
          if (cfg) {
            for (
              const key of [
                "expressions",
                "qualifiers",
                "commands",
                "connectors",
              ] as const
            ) hiddenCounts[key] = cfg[key].length;
            safePolicy.fidelity = {
              ...cfg,
              expressions: [],
              qualifiers: [],
              commands: [],
              connectors: [],
            };
          }
        }
        const result = Result.parse({
          fidelity,
          repetitions: repeats,
          mode: args.mode,
          policy: safePolicy,
          hiddenCounts: Object.keys(hiddenCounts).length
            ? hiddenCounts
            : undefined,
          draft,
          samples,
          findings,
        });
        return {
          dataHandles: [
            await context.writeResource("review", "editorial-review", result),
          ],
        };
      },
    },

    // Writes the entire voice profile to a versioned resource. Run this after
    // editing globalArguments so the companion skill can pull structured data
    // instead of parsing YAML at runtime.
    get: {
      description: "Retrieve the full voice profile",
      arguments: z.object({}),
      execute: async (
        _args: Record<string, never>,
        context: {
          globalArgs: z.infer<typeof VoiceGlobalArgsSchema>;
          logger: { info: (m: string, v?: Record<string, unknown>) => void };
          writeResource: (
            s: string,
            n: string,
            d: Record<string, unknown>,
          ) => Promise<unknown>;
        },
      ) => {
        const g = context.globalArgs;
        context.logger.info("Retrieving voice profile");
        const handle = await context.writeResource(
          "profile",
          "voice-profile",
          VoiceGlobalArgsSchema.parse(g),
        );
        return { dataHandles: [handle] };
      },
    },
    // Stores a writing example as a versioned data artifact. The content field
    // is markdown: paste in a real excerpt from your best work, then add
    // annotations explaining what makes it work and why the AI should
    // pattern-match against it. The more specific the annotations, the better
    // the output. "This sentence is good" is useless. "This sentence works
    // because it names the actual technical work rather than just claiming the
    // integration exists, so a technical reader can evaluate the claim" is
    // what actually moves the needle.
    "add-reference": {
      description:
        "Add or update a reference document for voice pattern-matching",
      arguments: z.object({
        name: z.string().describe(
          "Reference document name (e.g., example-proposal-excerpt)",
        ),
        content: z.string().describe(
          "Markdown content of the reference document",
        ),
        metadata: ReferenceMetadata.optional(),
      }),
      execute: async (
        args: {
          name: string;
          content: string;
          metadata?: z.infer<typeof ReferenceMetadata>;
        },
        context: {
          logger: {
            info: (m: string, v?: Record<string, unknown>) => void;
          };
          writeResource: (
            s: string,
            n: string,
            d: Record<string, unknown>,
          ) => Promise<unknown>;
        },
      ) => {
        const selected = excerpt(
          args.content,
          args.metadata?.sampleLines,
          args.name,
        );
        if (args.metadata?.paragraphRoles?.length) {
          passages(selected, args.metadata.paragraphRoles, args.name);
        }
        context.logger.info("Adding reference document: {name}", {
          name: args.name,
        });
        const handle = await context.writeResource(
          "reference",
          `reference-${args.name}`,
          {
            name: args.name,
            content: args.content,
            ...(args.metadata && { metadata: args.metadata }),
          },
        );
        return { dataHandles: [handle] };
      },
    },
    // Stores a wrong/right anti-pattern pair as a standalone versioned
    // artifact. Anti-patterns are indexed by name so the AI can retrieve
    // them by category. Prefer this over editing globalArguments antiPatterns
    // directly when you want to add one without a full profile re-publish —
    // the resource accumulates independently and CEL can query it via
    // data.latest(<model>, "anti-pattern-<name>").attributes.
    "add-anti-pattern": {
      description:
        "Add or update an anti-pattern (wrong/right pair) for voice enforcement",
      arguments: z.object({
        name: z.string().describe(
          "Anti-pattern identifier (e.g., passive-voice, bullet-overload)",
        ),
        description: z.string().describe(
          "Short description of what this anti-pattern catches",
        ),
        wrong: z.string().describe("Example of the wrong form"),
        right: z.string().describe("Example of the correct form"),
        explanation: z.string().describe(
          "Why the wrong form fails and why the right form works",
        ),
      }),
      execute: async (
        args: {
          name: string;
          description: string;
          wrong: string;
          right: string;
          explanation: string;
        },
        context: {
          logger: {
            info: (m: string, v?: Record<string, unknown>) => void;
          };
          writeResource: (
            s: string,
            n: string,
            d: Record<string, unknown>,
          ) => Promise<unknown>;
        },
      ) => {
        context.logger.info("Adding anti-pattern: {name}", {
          name: args.name,
        });
        const handle = await context.writeResource(
          "anti-pattern",
          `anti-pattern-${args.name}`,
          {
            name: args.name,
            description: args.description,
            wrong: args.wrong,
            right: args.right,
            explanation: args.explanation,
          },
        );
        return { dataHandles: [handle] };
      },
    },
  },
};
