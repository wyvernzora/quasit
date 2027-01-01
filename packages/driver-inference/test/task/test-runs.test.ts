import { expect, test, vi } from "vitest";
import type { Context } from "@earendil-works/pi-ai";

import type { HostTool, TestPlan } from "@quasit/core";

import { setup } from "../support/fixture.js";
import { answer, query, read, reader, submit, withLookup } from "../support/classifier.js";
import { evaluatorFor } from "../support/evaluation.js";

/** A classifier whose model reads the policy once and then submits, run as a test run with the plan. */
async function testRun(test: TestPlan) {
  const { provider, runtime } = await setup();
  const execute = vi.fn<HostTool["execute"]>(() => Promise.resolve({ policy: "live" }));
  const { evaluate } = evaluatorFor(runtime, [withLookup], [{ contract: reader, execute }]);
  const contexts: Context[] = [];
  const respond = (reply: ReturnType<typeof read>) => (context: Context) => {
    contexts.push(context);
    return reply;
  };
  provider.setResponses([respond(read()), respond(submit())]);
  const output = await evaluate("classify", query, { test });
  return { output, execute, reply: contexts[1]?.messages.at(-1) };
}

test("a call the model makes is answered from the plan and never reaches the tool", async () => {
  const answers = { [reader.name]: [{ input: { count: 1 }, output: { policy: "recorded" } }] };
  const { output, execute, reply } = await testRun({ answers });
  expect(output).toEqual(answer);
  expect(execute).not.toHaveBeenCalled();
  expect(reply).toMatchObject({ role: "toolResult", isError: false });
  expect(JSON.stringify(reply)).toContain("recorded");
});

test("a call the model makes that the plan does not allow is refused, and the model reads why", async () => {
  const { output, execute, reply } = await testRun({});
  expect(output).toEqual(answer);
  expect(execute).not.toHaveBeenCalled();
  expect(reply).toMatchObject({ role: "toolResult", isError: true });
  expect(JSON.stringify(reply)).toContain("Refused in a test run. Name it in live or give it an answer: policy/read");
});
