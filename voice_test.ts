import { model } from "./writing_voice/voice.ts";
import assert from "node:assert/strict";

const base = {
  voiceIdentity: "Narrator",
  proseRules: "Use everyday language",
  tiers: [],
  audiences: [],
  documentTypes: [],
};
const capture = {
  logger: { info: () => {} },
  writeResource: (
    spec: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise.resolve({ spec, name, data }),
};
for (
  const fields of [
    {
      organizationName: "Example",
      positioningFramework: "Community",
      tiers: [{ name: "news", description: "Updates", register: "full" }],
    },
    {
      individualName: "River",
      tiers: [{
        name: "essay",
        description: "Personal",
        register: "reflective",
      }],
    },
    {
      individualName: "Sky",
      tiers: [{ name: "notes", description: "Field notes" }],
      audiences: [{
        name: "friends",
        depthLevel: "casual",
        readingFor: "stories",
        guidance: "informal",
      }],
    },
  ]
) {
  Deno.test("profile round trip " + fields.tiers[0].name, async () => {
    const globalArgs = model.globalArguments.parse({ ...base, ...fields });
    const result = await model.methods.get.execute({}, {
      ...capture,
      globalArgs,
    });
    assert.deepEqual(result.dataHandles[0], {
      spec: "profile",
      name: "voice-profile",
      data: { ...base, ...fields, antiPatterns: [], killList: [] },
    });
    assert.deepEqual(
      model.resources.profile.schema.parse(globalArgs),
      globalArgs,
    );
  });
}
Deno.test("legacy and annotated references", async () => {
  const method = model.methods["add-reference"];
  const sample = { name: "example", content: "Hello" };
  for (
    const input of [sample, {
      ...sample,
      metadata: {
        authorship: "human",
        sourceType: "letter",
        tier: "notes",
        audience: "friends",
        intent: "invite",
        approved: false,
        referencePriority: "high",
      },
    }]
  ) {
    const result = await method.execute(method.arguments.parse(input), capture);
    assert.deepEqual(result.dataHandles[0], {
      spec: "reference",
      name: "reference-example",
      data: input,
    });
    assert.deepEqual(model.resources.reference.schema.parse(input), input);
  }
  for (
    const metadata of [{ referencePriority: "urgent" }, { approved: "false" }, {
      aproved: false,
    }]
  ) {
    assert.equal(
      method.arguments.safeParse({ ...sample, metadata }).success,
      false,
    );
  }
});

import { measure } from "./writing_voice/voice.ts";
Deno.test("markdown and sentence statistics", () => {
  assert.deepEqual(
    measure("# Title\n\nDon't stop. Stay right here now!\n\n- Wait.\n- Stay."),
    {
      headings: 1,
      bullets: 2,
      words: 8,
      sentences: 4,
      paragraphs: 2,
      medianSentenceWords: 1.5,
      medianParagraphWords: 4,
      sentenceStdDev: 1.2,
      duplicates: 0,
    },
  );
  assert.equal(measure("").medianSentenceWords, 0);
});
const editorial = model.globalArguments.parse({
  killList: ["very special", "adapt (as a verb)", "Either X or Y"],
  antiPatterns: [{
    name: "filler",
    description: "Example",
    wrong: "this is filler",
    right: "specifics",
    explanation: "Example",
  }],
  ...base,
  editorialEconomy: {
    defaults: { editing: "light" },
    conversation: { maxWords: 3 },
    document: { maxWords: 40 },
  },
  tiers: [{
    name: "field",
    description: "field notes",
    editorialPolicy: { maxWords: 20 },
  }],
  documentTypes: [{
    name: "journal",
    defaultTier: "field",
    structure: "free",
    editorialPolicy: { maxWords: 15 },
  }],
  audiences: [{
    name: "team",
    readingFor: "news",
    depthLevel: "general",
    guidance: "plain",
    editorialPolicy: { maxWords: 10 },
  }],
});
async function review(input: Record<string, unknown>) {
  const method = model.methods.review;
  const args = method.arguments.parse({
    draft: "We went home today. We went home today.",
    mode: "document",
    ...input,
  });
  const result = await method.execute(args, {
    ...capture,
    globalArgs: editorial,
    readResource: (name: string) =>
      Promise.resolve(
        name === "reference-missing" ? null : {
          content: "Annotation\nOne sentence.",
          metadata: {
            approved: name !== "reference-no",
            sampleLines: { start: 2, end: 2 },
            tier: name === "reference-other" ? "other" : "field",
          },
        },
      ),
  });
  return model.resources.review.schema.parse(
    (result.dataHandles[0] as { data: unknown }).data,
  );
}
Deno.test("editorial mode and override precedence", async () => {
  const conversation = await review({ mode: "conversation" });
  assert.deepEqual(conversation.policy, { editing: "light", maxWords: 3 });
  assert.equal(conversation.draft.duplicates, 1);
  assert.ok(conversation.findings.includes("Over word budget by 5"));
  assert.equal((await review({})).policy.maxWords, 40);
  assert.equal((await review({ tier: "field" })).policy.maxWords, 20);
  assert.equal((await review({ documentType: "journal" })).policy.maxWords, 15);
  assert.equal(
    (await review({ documentType: "journal", audience: "team" })).policy
      .maxWords,
    10,
  );
  await assert.rejects(() => review({ tier: "missing" }), /Unknown tier/);
});
Deno.test("sample selection and privacy", async () => {
  const result = await review({
    tier: "field",
    references: ["yes", "no", "other", "yes"],
  });
  assert.deepEqual(result.samples.map((s) => s.name), ["yes"]);
  assert.equal(result.samples[0].stats.words, 2);
  assert.doesNotMatch(JSON.stringify(result), /home today|One sentence/);
});

import { repetitions } from "./writing_voice/voice.ts";
Deno.test("nearby modifiers and phrases use prose paragraph numbers", () => {
  const text =
    "# Heading\n\nFairly new. Quite a bit here.\n\nA fairly good idea, quite a bit earlier.\n\nQuite a bit later, FAIRLY old.";
  const report = repetitions(text, { includePhrases: true });
  for (const phrase of ["fairly", "quite a bit"]) {
    const hit = report.find((x) => x.phrase === phrase)!;
    assert.deepEqual(hit.paragraphs, [1, 2, 3]);
    assert.equal(hit.closestGap, 1);
    assert.equal(hit.count, 3);
  }
  assert.deepEqual(repetitions(text, { paragraphGap: 0 }), []);
  assert.deepEqual(repetitions(text, { checkRepetition: false }), []);
});
Deno.test("watch terms normalize apostrophes and ignore code, headings and link URLs", () => {
  const text =
    "# I’m\n\nI’m [here](https://example.com). `I'm`\n\n```\nI'm\n```\n\nI'm ready.";
  const hits = repetitions(text, { watchPhrases: ["I'm"] });
  assert.deepEqual(hits, [{
    paragraphs: [1, 2],
    firstWord: 1,
    wordCount: 1,
    count: 2,
    closestGap: 1,
  }]);
});
Deno.test("long phrases collapse nested hits and respect allowed terminology", () => {
  const sentence = "Check the firmware revision today.";
  const draft = sentence + "\n\nLater.\n\nElsewhere.\n\n" + sentence;
  assert.deepEqual(
    repetitions(draft, { includePhrases: true }).map((x) => x.phrase),
    ["check the firmware revision today"],
  );
  assert.deepEqual(
    repetitions(draft, { allowPhrases: ["Firmware revision"] }),
    [],
  );
  assert.deepEqual(
    repetitions("one two. Three four. One two. Three four."),
    [],
  );
});
Deno.test("review returns actionable locations without copying prose", async () => {
  const result = await review({
    draft: "A very good question. A very good question.",
  });
  assert.equal(result.repetitions?.[0].closestGap, 0);
  assert.equal(result.repetitions?.[0].phrase, undefined);
  assert.ok(result.findings.some((s) => s.includes("recurring wording")));
});

Deno.test("wraps preserve phrases", () =>
  assert.equal(
    repetitions("the green\nroom here. the green room here.").length,
    1,
  ));
Deno.test("overlapping windows report once", () =>
  assert.equal(
    repetitions("one two three four five six seven eight nine ten. ".repeat(2))
      .length,
    1,
  ));
Deno.test("ambiguous ly suffix", () =>
  assert.deepEqual(repetitions("monthly. supply. ".repeat(3)), []));
Deno.test("indented fences", () =>
  assert.equal(measure("hello\n  ```js\n  skip this\n  ```\nworld").words, 2));
Deno.test("decimal quantity", () =>
  assert.equal(
    repetitions("3.25 hours per drop. ".repeat(2), { includePhrases: true })[0]
      .phrase,
    "3.25 hours per drop",
  ));

Deno.test("wrapping and Markdown preserve prose statistics", () => {
  const line = "These are some words in a sentence.";
  const wrapped = line.replace("words in", "words\nin");
  assert.deepEqual(measure(wrapped), measure(line));
  assert.equal(measure(wrapped + "\n\n" + line).duplicates, 1);
  assert.equal(
    measure(
      "---\ntitle: ignore me\n---\nOk.\n~~~\nskip\n~~~\n````\n```\nskip\n````\n```\nskip",
    ).words,
    1,
  );
  assert.equal(
    measure("| A | B |\n|---|---|\n| C | D |\n\nReal https://example.com/docs")
      .words,
    1,
  );
  assert.deepEqual(
    repetitions("See https://example.com/docs/guide/install. ".repeat(3)),
    [],
  );
});
Deno.test("complete run and extra prefix retain correct counts", () => {
  const run = Array.from({ length: 20 }, (_, i) => "term" + i);
  const out = repetitions(
    [run, run, run.slice(0, 8)].map((r) => r.join(" ")).join(".\n\n"),
  );
  assert.deepEqual(out.map((r) => [r.wordCount, r.count]), [[8, 3], [20, 2]]);
});
Deno.test("reference diagnostics and rhythm", async () => {
  await assert.rejects(
    review({ references: ["missing"] }),
    /Missing reference: missing/,
  );
  assert.match(
    (await review({ references: ["other"] })).findings.join(" "),
    /No eligible/,
  );
  assert.match(
    (await review({ tier: "field", references: ["yes"] })).findings.join(" "),
    /sentenceStdDev/,
  );
});
Deno.test("configured wording, openings and series checks respect redaction", async () => {
  const out = await review({
    draft:
      "This is filler. This is very special. This is not just an example, it's a test. We tried. We checked. We stopped.",
    relatedDrafts: ["This is filler again."],
  });
  const messages = out.findings.join(" ");
  for (
    const word of [
      "killList",
      "antiPatterns",
      "formulaic",
      "Repeated sentence opener",
      "across 2 drafts",
    ]
  ) assert.ok(messages.includes(word), word);
  assert.doesNotMatch(messages, /filler|very special/);
});

Deno.test("review links series findings to primary prose only", async () => {
  const r = await review({
    draft: "Start here.\n\nEither adapt or stop.",
    relatedDrafts: [
      "Either adapt or stop. Another opening here.",
      "Another opening here.",
    ],
  });
  assert.equal(r.findings.filter((x) => x.includes("Shared")).length, 1);
  assert.match(r.findings.join(" "), /paragraph 2, word 1/);
  for (const n of [2, 3]) {
    assert.ok(r.findings.includes("Remove killList entry " + n));
  }
});
Deno.test("rules retain prose and adjacent rotations collapse", () => {
  assert.equal(measure("---\nOne two three four.\n---\nFive six.").words, 6);
  assert.equal(
    repetitions("one two three four five six seven ".repeat(3)).length,
    1,
  );
});
Deno.test("collection counts documents, describes structure, redacts shared wording", async () => {
  const r = await review({
    draft: "# What happened?\n\nWe tested a small sample today.",
    relatedDrafts: [
      "# Where?\n\nTry a small sample here.",
      "# Which?\n\nPick a small sample first.",
    ],
  });
  assert.match(
    r.findings.join(" "),
    /Shared phrase across 3 drafts at paragraph 1, word 3/,
  );
  assert.match(r.findings.join(" "), /Question headlines/);
  assert.doesNotMatch(r.findings.join(" "), /small sample/);
});

Deno.test("collection skips link footers and list sentences", async () => {
  const draft =
    "1. Read this. Then go.\n\nWe came home after lunch.\n\n## Links\n\n- [Short link](https://example.org)\n[Other](https://example.org)";
  const out = await review({ draft, relatedDrafts: [draft, draft] });
  for (const key of ["first", "last"]) {
    assert.ok(
      out.findings.some((f) =>
        f.startsWith(key + " (primary vs peer median): 5 vs 5 ")
      ),
    );
  }
});
Deno.test("one phrase count spans positions and overlapping windows", async () => {
  const r = await review({
    draft: "Red green blue gold. See red green blue gold.",
    relatedDrafts: ["Try red green blue gold.", "Red green blue gold."],
  });
  const hits = r.findings.filter((f) => f.startsWith("Shared"));
  assert.equal(hits.length, 1);
  assert.match(hits[0], /across 3 drafts/);
});
Deno.test("articles do not trigger repeated opener warnings", async () => {
  const r = await review({
    draft: "The sun rose. The train arrived. The day ended.",
  });
  assert.ok(!r.findings.some((f) => f.includes("Repeated sentence opener")));
});

async function fidelityProbe(
  provenance: string,
  approved: boolean,
  draft = "Try it. Check it. Why? Where?",
  previousDraft = "Maybe we can walk and talk about this together.",
  references = ["sample"],
) {
  const method = model.methods.review;
  const args = method.arguments.parse({
    draft,
    previousDraft,
    references,
    mode: "document",
  });
  const result = await method.execute(args, {
    ...capture,
    globalArgs: model.globalArguments.parse({
      ...base,
      killList: ["maybe"],
      editorialEconomy: {
        document: {
          fidelity: {
            qualifiers: ["maybe"],
            connectors: ["and"],
            commands: ["try", "check"],
            longWords: 7,
            shortWords: 3,
          },
        },
      },
    }),
    readResource: (name: string) =>
      Promise.resolve({
        content: name === "reference-long"
          ? "We went home. ".repeat(60)
          : "Maybe we can walk and talk about this together.",
        metadata: {
          provenance,
          approved,
          tier: name === "reference-other" ? "other" : undefined,
        },
      }),
  });
  return model.resources.review.schema.parse(
    (result.dataHandles[0] as { data: unknown }).data,
  );
}
Deno.test("fidelity is opt-in and separates author observations from editing", async () => {
  assert.equal((await review({})).fidelity, undefined);
  const r = await fidelityProbe("original", true);
  assert.equal(r.fidelity?.draft.questionRun, 2);
  assert.equal(r.fidelity?.draft.commandRun, 2);
  assert.equal(r.fidelity?.previous?.longPercent, 100);
  assert.equal(r.fidelity?.draft.shortPercent, 100);
  assert.equal(r.fidelity?.previous?.connectorsPer1000, 111.1);
  assert.match(r.fidelity!.observations.join(" "), /qualifiersPer1000 fell/);
  assert.match(r.fidelity!.observations.join(" "), /conflict with killList/);
  assert.doesNotMatch(JSON.stringify(r.fidelity), /walk and talk/);
  assert.match(r.fidelity!.observations.join(" "), /questionRun/);
  assert.doesNotMatch(
    r.findings.join(" "),
    /questionRun|commandRun|consecutive questions/,
  );
});
Deno.test("approved AI outputs and undeclared provenance cannot establish fidelity", async () => {
  for (const origin of ["assisted", "generated", "unknown"]) {
    const r = await fidelityProbe(origin, true);
    assert.equal(r.samples.length, 1);
    assert.equal(r.fidelity?.sources[0].eligible, false);
  }
  assert.equal(
    (await fidelityProbe("original", false)).fidelity?.sources[0].reason,
    "rejected",
  );
  assert.match(
    (await fidelityProbe("conversation", true)).fidelity!.observations.join(
      " ",
    ),
    /Limited conversation/,
  );
});
Deno.test("no preservation warning for unchanged text", async () => {
  const r = await fidelityProbe(
    "original",
    true,
    "Maybe we can walk and talk about this together.",
  );
  assert.doesNotMatch(r.fidelity!.observations.join(" "), /fell/);
});

Deno.test("fidelity warns on overshoot and weights larger references", async () => {
  const r = await fidelityProbe(
    "original",
    true,
    "Maybe maybe now.",
    "We went home.",
    ["sample", "long", "other"],
  );
  assert.equal(r.samples.length, 2);
  assert.equal(r.fidelity?.sources[2].reason, "scope");
  assert.equal(r.fidelity?.sources[2].metrics, undefined);
  assert.match(
    r.fidelity!.observations.join(" "),
    /qualifiersPer1000 rose from 0 to 666.7 .weighted reference median 0/,
  );
});
Deno.test("fidelity reports absent prior draft and keeps editorial samples", async () => {
  const r = await fidelityProbe("unknown", true, "Why? Where?", "");
  assert.match(r.fidelity!.observations.join(" "), /Edit comparison skipped/);
  assert.doesNotMatch(
    r.fidelity!.observations.join(" "),
    /questionRun|rose from|fell from/,
  );
  assert.equal(r.samples.length, 1);
});

async function contextProbe(roles: string[], provenance = "original") {
  const method = model.methods.review;
  const args = method.arguments.parse({
    draft:
      "# Header\n\nTry it.\n\nIt works because the roots are deep.\n\n- [Link](https://example.org)",
    mode: "document",
    paragraphRoles: roles,
    previousDraft: "As it happens, it works.",
    references: ["notes"],
  });
  const result = await method.execute(args, {
    ...capture,
    globalArgs: model.globalArguments.parse({
      ...base,
      editorialEconomy: {
        document: {
          fidelity: { expressions: ["as it happens", "never present"] },
        },
      },
    }),
    readResource: () =>
      Promise.resolve({
        content:
          "Annotation\nAs it happens, the roots reach the water deep below.\n\nDig here.",
        metadata: {
          approved: true,
          provenance,
          sampleLines: { start: 2, end: 4 },
          paragraphRoles: ["reason", "step"],
        },
      }),
  });
  return model.resources.review.schema.parse(
    (result.dataHandles[0] as { data: unknown }).data,
  ).fidelity!;
}
Deno.test("register follows role labels across reordered passages and excerpt ranges", async () => {
  const r = await contextProbe(["step", "reason"]);
  assert.equal(r.contexts?.[0].sources[0].metrics.words, 2);
  assert.equal(r.contexts?.[1].sources[0].metrics.words, 10);
  assert.deepEqual(r.expressions?.[0].sources, ["notes"]);
  assert.deepEqual(r.expressions?.[1].sources, []);
  assert.match(r.observations.join(" "), /Expression 1 disappeared/);
  assert.doesNotMatch(JSON.stringify(r), /roots|as it happens/i);
  await assert.rejects(contextProbe(["step"]), /role count mismatch/);
});
Deno.test("generated material cannot establish expression or register evidence", async () => {
  const r = await contextProbe(["step", "reason"], "generated");
  assert.deepEqual(r.contexts?.[0].sources, []);
  assert.deepEqual(r.expressions?.[0].sources, []);
  assert.doesNotMatch(r.observations.join(" "), /disappeared/);
});

async function auditReview(
  draft: string,
  content = "As it happens, yes.",
  extra: Record<string, unknown> = {},
  meta: Record<string, unknown> = {},
  roles: string[] = [],
  previousDraft = "As it happens, yes.",
) {
  const m = model.methods.review;
  const globalArgs = model.globalArguments.parse({
    ...base,
    editorialEconomy: {
      document: {
        allowPhrases: ["secretallow"],
        watchPhrases: ["secretwatch"],
        fidelity: {
          expressions: ["As it happens"],
          qualifiers: ["secretqualifier"],
          connectors: ["secretconnector"],
          commands: ["secretcommand"],
        },
      },
    },
    ...extra,
  });
  const result = await m.execute(
    m.arguments.parse({
      draft,
      previousDraft,
      references: ["sample"],
      mode: "document",
      paragraphRoles: roles,
    }),
    {
      ...capture,
      globalArgs,
      readResource: () =>
        Promise.resolve({
          content,
          metadata: { provenance: "original", approved: true, ...meta },
        }),
    },
  );
  return model.resources.review.schema.parse(
    (result.dataHandles[0] as { data: unknown }).data,
  );
}
Deno.test("hidden policy and role labels stay out of the entire report", async () => {
  const r = await auditReview("A new line.", undefined, {}, {
    paragraphRoles: ["privaterole"],
  }, ["privaterole"]);
  assert.doesNotMatch(
    JSON.stringify(r),
    /as it happens|secret\w+|privaterole/i,
  );
  assert.equal(r.hiddenCounts?.expressions, 1);
  assert.match(
    r.fidelity!.observations.join(" "),
    /Provisional role 1.*1 document/,
  );
  assert.doesNotMatch(
    r.fidelity!.observations.join(" "),
    /one source accounts for 100/,
  );
});
Deno.test("removing prohibited expressions never prompts restoration", async () => {
  for (
    const extra of [{ killList: ["As it happens (filler)"] }, {
      antiPatterns: [{
        name: "test",
        description: "test",
        wrong: "As it happens",
        right: "",
        explanation: "test",
      }],
    }]
  ) {
    const r = await auditReview("New.", undefined, extra);
    assert.equal(r.fidelity!.expressions![0].previousCount, 1);
    assert.doesNotMatch(r.fidelity!.observations.join(" "), /disappeared/);
  }
});
Deno.test("wrapped prose survives and quoted replies supply no expression evidence", async () => {
  const r = await auditReview(
    "Can I ask\n- as it happens, yes.\n55. more words.",
    "> As it happens, yes.\n\nOwn words.",
  );
  assert.equal(r.fidelity?.draft.words, 10);
  assert.equal(r.fidelity?.expressions?.[0].draftCount, 1);
  assert.deepEqual(r.fidelity?.expressions?.[0].sources, []);
});
Deno.test("mask complete fences before slicing inside a reference", async () => {
  const r = await auditReview(
    "Text.",
    "Intro\n~~~\nskip\n~~~\nAs it happens, yes.",
    {},
    { sampleLines: { start: 3, end: 5 } },
  );
  assert.equal(r.fidelity?.sources[0].metrics?.words, 4);
  assert.equal(r.fidelity?.expressions?.[0].sources.length, 1);
});
Deno.test("lists with continuations preserve paragraph numbering and moving a phrase to a list is not deletion", async () => {
  const r = await auditReview(
    "- As it happens\n  continuation\n\nActual prose.",
    undefined,
    {},
    {},
    ["reason"],
  );
  assert.deepEqual(r.fidelity?.contexts?.[0].paragraphs, [2]);
  assert.equal(r.fidelity?.draft.words, 2);
  assert.doesNotMatch(r.fidelity!.observations.join(" "), /disappeared/);
});
Deno.test("invalid paragraph roles fail before a reference is stored", async () => {
  const m = model.methods["add-reference"];
  await assert.rejects(
    m.execute({
      name: "demo",
      content: "- item\n  continuation\n\nStory.",
      metadata: { paragraphRoles: ["a", "b"] },
    }, capture),
    /counted paragraphs 2/,
  );
});
Deno.test("duplicate or tokenless expressions fail at configuration", () => {
  for (const expressions of [["Now", "now"], ["..."]]) {
    assert.throws(() =>
      model.globalArguments.parse({
        ...base,
        editorialEconomy: { document: { fidelity: { expressions } } },
      })
    );
  }
});
Deno.test("attached lists exclude item text but preserve the introduction", async () => {
  for (
    const text of [
      "The plan:\n- as it happens",
      "The plan\n1. as it happens\n2. another entry",
    ]
  ) {
    const r = await auditReview(text, text);
    assert.equal(r.fidelity?.draft.words, 2);
    assert.deepEqual(r.fidelity?.expressions?.[0].sources, []);
  }
});
Deno.test("longer prohibitions suppress only fully covered removals", async () => {
  for (
    const extra of [{ killList: ["As it happens, yes"] }, {
      antiPatterns: [{
        name: "test",
        wrong: "As it happens, yes.",
        right: "Yes.",
        description: "example",
        explanation: "plain",
      }],
    }]
  ) {
    const r = await auditReview("New.", undefined, extra);
    assert.doesNotMatch(r.fidelity!.observations.join(" "), /disappeared/);
    const mixed = await auditReview(
      "New.",
      undefined,
      extra,
      {},
      [],
      "As it happens, yes. As it happens, no.",
    );
    assert.match(mixed.fidelity!.observations.join(" "), /disappeared/);
  }
});
Deno.test("dominant source marks drift provisional only for groups of three or more", async () => {
  const r = await fidelityProbe(
    "original",
    true,
    "Maybe maybe now.",
    "We went home.",
    ["sample", "long", "third"],
  );
  assert.match(r.fidelity!.observations.join(" "), /one source accounts/);
  assert.match(
    r.fidelity!.observations.join(" "),
    /weighted reference median 0, provisional/,
  );
});
