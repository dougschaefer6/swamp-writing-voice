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
