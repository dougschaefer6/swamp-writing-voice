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
      Promise.resolve({
        content: "Annotation\nOne sentence.",
        metadata: {
          approved: name !== "reference-no",
          sampleLines: { start: 2, end: 2 },
          tier: name === "reference-other" ? "other" : "field",
        },
      }),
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
