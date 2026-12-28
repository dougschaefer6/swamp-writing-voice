import assert from "node:assert/strict";
import { parse } from "jsr:@std/yaml@1";
import source from "./workflows/workflow-writing-voice-decide.yaml" with {
  type: "text",
};

Deno.test("only a successful owner gate can schedule the decision", () => {
  const { jobs } = parse(source) as {
    jobs: {
      steps: {
        name: string;
        allowFailure: boolean;
        dependsOn: unknown;
        task: {
          methodName: string;
          type: string;
          prompt: string;
          modelIdOrName: string;
          inputs: Record<string, string>;
        };
      }[];
    }[];
  };
  assert.equal(jobs.length, 1);
  const steps = jobs[0].steps;
  assert.equal(steps.length, 3);
  const [check, gate, apply] = steps;
  assert.equal(check.task.methodName, "check-preference");
  assert.equal(gate.task.type, "manual_approval");
  assert.match(gate.task.prompt, /e\.guidance/);
  assert.equal(apply.task.methodName, "decide");
  assert.equal(apply.task.inputs.action, "approve");
  for (const [step, after] of [[gate, check], [apply, gate]]) {
    assert.deepEqual(step.dependsOn, [{
      step: after.name,
      condition: { type: "succeeded" },
    }]);
    assert.equal(after.allowFailure, false);
  }
  assert.equal(check.task.modelIdOrName, apply.task.modelIdOrName);
  for (const key of ["name", "revision"]) {
    assert.equal(check.task.inputs[key], apply.task.inputs[key]);
  }
});
