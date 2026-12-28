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

const Policy = z.object({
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
  mode: z.enum(["conversation", "document"]),
  references: z.array(z.string().min(1)).default([]),
  tier: z.string().optional(),
  documentType: z.string().optional(),
  audience: z.string().optional(),
  intent: z.string().optional(),
});
const words = (s: string) =>
  s.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? [];
function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return !sorted.length
    ? 0
    : sorted.length % 2
    ? sorted[i]
    : (sorted[i - 1] + sorted[i]) / 2;
}
/**
 * Measure English prose rhythm, paragraph lengths and repeated sentences.
 * Excludes Markdown headings and fenced backtick code from word counts.
 */
export function measure(text: string) {
  const blocks = text.replace(/\r/g, "").replace(/^```[^]*?^```.*$/gm, "")
    .split(/\n\s*\n/);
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
      if (/^\s*(?:[-*+]|\d+[.)])\s/.test(line)) bullets++;
      return true;
    });
    const body = lines.join("\n");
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
type Hit = { paragraph: number; start: number };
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
  const body = text.replace(/\r/g, "").replace(
    /^[ \t]*```[^]*?^[ \t]*```.*$/gm,
    "",
  );
  for (const block of body.split(/\n\s*\n/)) {
    const prose = block.replace(/^\s*#{1,6}\s.*$/gm, "").replace(
      /`[^`\n]+`/g,
      ".",
    ).replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    if (!words(prose).length) continue;
    paragraph++;
    let pos = 0;
    for (const part of prose.split(/[.!?;:。！？\n•]+/u)) {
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
          const modifier = size === 1 && phrase.length >= 5 &&
            phrase.endsWith("ly");
          if ((size < 3 || size > 6) && !modifier && !watch.has(phrase)) {
            continue;
          }
          const hits = index.get(phrase) ?? [];
          const prev = hits.at(-1);
          if (prev?.paragraph === paragraph && prev.start + size > pos + i) {
            continue;
          }
          hits.push({ paragraph, start: pos + i });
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
  const selected: typeof candidates = [];
  for (const c of candidates) {
    if (
      !watch.has(c.phrase) &&
      selected.some((other) =>
        other.size > c.size && other.hits.length === c.hits.length &&
        c.hits.every((h, i) =>
          h.paragraph === other.hits[i].paragraph &&
          h.start >= other.hits[i].start &&
          h.start + c.size <= other.hits[i].start + other.size
        )
      )
    ) continue;
    selected.push(c);
  }
  return selected.sort((a, b) => a.gap - b.gap || b.hits.length - a.hits.length)
    .map(({ phrase, hits, gap, size }) => ({
      count: hits.length,
      paragraphs: hits.map((h) => h.paragraph),
      closestGap: gap,
      firstWord: hits[0].start + 1,
      wordCount: size,
      ...(policy.includePhrases ? { phrase } : {}),
    }));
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
const Result = z.object({
  mode: ReviewInput.shape.mode,
  policy: Policy,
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
  sampleLines: z.object({
    start: z.number().int().positive(),
    end: z.number().int().positive(),
  }).strict().optional(),
  authorship: z.string().optional(),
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
const Entry = Proposal.omit({ source: true, evidenceId: true }).extend({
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
  version: "2026.12.28.5",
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
          evidence: [{ source, evidenceId }],
          revision: 1,
          status: "observed",
        });
        return save(context, entries);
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
        const findings: string[] = [];
        for (const name of new Set(args.references)) {
          const raw = await context.readResource("reference-" + name);
          const ref = z.object({
            content: z.string(),
            metadata: ReferenceMetadata.optional(),
          }).parse(raw);
          const m = ref.metadata;
          if (
            m?.approved === false || (m?.tier && m.tier !== tier) ||
            (m?.audience && m.audience !== args.audience) ||
            (m?.intent && m.intent !== args.intent)
          ) continue;
          const span = m?.sampleLines;
          const lines = ref.content.split(/\r?\n/);
          if (span && (span.start > span.end || span.end > lines.length)) {
            throw Error("Invalid sample line range for " + name);
          }
          const stats = measure(
            span
              ? lines.slice(span.start - 1, span.end).join("\n")
              : ref.content,
          );
          if (stats.words) samples.push({ name, stats });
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
        if (samples.length) {
          for (
            const key of [
              "medianSentenceWords",
              "medianParagraphWords",
            ] as const
          ) {
            const typical = median(samples.map((s) => s.stats[key]));
            if (typical && draft[key]) {
              findings.push(
                key + ": " + draft[key] + " vs sample median " + typical +
                  " (descriptive only)",
              );
            }
          }
        }
        const repeats = repetitions(args.draft, policy);
        if (repeats.length) {
          findings.push(
            "Review recurring wording at the indicated paragraphs for deliberate emphasis or necessary terminology.",
          );
        }
        const result = Result.parse({
          repetitions: repeats,
          mode: args.mode,
          policy,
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
