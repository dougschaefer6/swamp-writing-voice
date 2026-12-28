import { model } from "./writing_voice/voice.ts";
import assert from "node:assert/strict";
function fixture() {
  const store = new Map<string, Record<string, unknown>>();
  const globalArgs = model.globalArguments.parse({
    voiceIdentity: "Example",
    proseRules: "Plain",
    tiers: [],
    documentTypes: [],
    audiences: [],
    learning: { enabled: true, sources: ["conversation", "correction"] },
  });
  const context = {
    globalArgs,
    readResource: (name: string) =>
      Promise.resolve(structuredClone(store.get(name) ?? null)),
    writeResource: (
      spec: string,
      name: string,
      data: Record<string, unknown>,
    ) => {
      const schema =
        model.resources[spec as keyof typeof model.resources].schema;
      store.set(name, schema.parse(data));
      return Promise.resolve(name);
    },
  };
  const { propose, decide, guidance, compare, vote } = model.methods;
  return {
    store,
    globalArgs,
    propose: (proposal: unknown) =>
      propose.execute(propose.arguments.parse({ proposal }), context),
    decide: (input: unknown) =>
      decide.execute(decide.arguments.parse(input), context),
    compare: (input: unknown) =>
      compare.execute(compare.arguments.parse(input), context),
    vote: (input: unknown) =>
      vote.execute(vote.arguments.parse(input), context),
    guidance: async () => {
      await guidance.execute({}, context);
      return store.get("approved-guidance")?.entries;
    },
  };
}
const example = {
  name: "term",
  kind: "vocabulary",
  expression: "field note",
  mode: "document",
  guidance: "Use for an observation",
  source: "conversation",
  evidenceId: "a",
};
Deno.test("source gates, revision checks and retirement", async () => {
  const f = fixture();
  const settings = f.globalArgs.learning!;
  settings.enabled = false;
  await assert.rejects(f.propose(example), /disabled/);
  settings.enabled = true;
  await assert.rejects(
    f.propose({ ...example, source: "document" }),
    /disabled/,
  );
  await f.propose(example);
  await assert.rejects(f.propose(example), /already used/);
  const input = { action: "reinforce", name: "term", revision: 1 };
  await assert.rejects(
    f.decide({
      ...input,
      evidence: { source: "conversation", evidenceId: "a" },
    }),
    /Independent/,
  );
  await f.decide({
    ...input,
    evidence: { source: "conversation", evidenceId: "b" },
  });
  assert.deepEqual(await f.guidance(), []);
  await assert.rejects(f.decide({ ...input, action: "approve" }), /stale/);
  await f.decide({ ...input, action: "approve", revision: 2 });
  assert.deepEqual(await f.guidance(), [{
    name: "term",
    kind: "vocabulary",
    expression: "field note",
    mode: "document",
    guidance: example.guidance,
  }]);
  settings.sources = [];
  assert.deepEqual(await f.guidance(), []);
  await f.decide({ ...input, action: "retire", revision: 3 });
  settings.sources = ["conversation"];
  assert.deepEqual(await f.guidance(), []);
  await assert.rejects(
    f.decide({ ...input, action: "approve", revision: 4 }),
    /retired/,
  );
});
Deno.test("edit pairs require permission and stay out of guidance", async () => {
  const f = fixture();
  const proposal = {
    name: "edit",
    kind: "correction",
    source: "correction",
    evidenceId: "c",
    mode: "document",
    guidance: "Keep names",
    edit: { original: "A team", revision: "Team Blue" },
  };
  await assert.rejects(f.propose(proposal), /disabled/);
  f.globalArgs.learning!.storeEditPairs = true;
  await f.propose(proposal);
  await f.decide({ name: "edit", revision: 1, action: "approve" });
  assert.match(JSON.stringify(f.store.get("learning-log")), /Team Blue/);
  assert.doesNotMatch(
    JSON.stringify(await f.guidance()),
    /Team Blue|original|evidence/,
  );
});
Deno.test("blind labels, distinct candidates and one vote per trial", async () => {
  const f = fixture();
  const candidates = [{ source: "source-one", text: "a" }, {
    source: "source-two",
    text: "b",
  }];
  const name = "trial";
  await assert.rejects(
    f.compare({ name, candidates: [candidates[0], candidates[0]] }),
    /distinct/,
  );
  await f.compare({ name, candidates });
  await assert.rejects(f.compare({ name, candidates }), /already used/);
  const ballot = model.resources.ballot.schema.parse(
    f.store.get("ballot-trial"),
  );
  assert.doesNotMatch(JSON.stringify(ballot), /source-/);
  await assert.rejects(f.vote({ name, label: "C" }), /Invalid/);
  await f.vote({ name, label: "B" });
  assert.equal(
    f.store.get("result-trial")?.winner,
    candidates.find((c) => c.text === ballot.options[1].text)?.source,
  );
  await assert.rejects(f.vote({ name, label: "A" }), /already decided/);
});
Deno.test("approval quotes escape both fields without changing vocabulary", async () => {
  const f = fixture();
  await f.propose({
    name: "quoted",
    kind: "vocabulary",
    mode: "document",
    source: "conversation",
    evidenceId: "test",
    expression: "“example”",
    guidance: "Keep ” here.",
  });
  const [entry] =
    model.resources.learning.schema.parse(f.store.get("learning-log")).entries;
  assert.equal(entry.expression, "“example”");
  assert.doesNotMatch(entry.promptText!, /[“”]/);
  assert.match(entry.promptText!, /\\u201d/);
});
