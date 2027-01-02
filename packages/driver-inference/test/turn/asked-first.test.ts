import { expect, onTestFinished, test, vi } from "vitest";
import {
  type Context,
  fauxAssistantMessage as message,
  fauxToolCall as call,
  type ToolCall,
} from "@earendil-works/pi-ai";

import { type EdgeDecorator, type HostTool, type JsonObject, ToolError } from "@quasit/core";

import type { JournalRecord } from "../../../core/test/support/journal.js";
import { callOf } from "../../../core/test/support/recording/observations.js";
import type { Tool } from "../../src/driver/contract.js";
import type { ModelRequest } from "../../src/driver/recorder.js";
import { modelRequest } from "../../src/provider/model-request.js";
import { answer, classifier, query, submit } from "../support/classifier.js";
import { evaluatorFor } from "../support/evaluation.js";
import { config, setup, tool } from "../support/fixture.js";

const notDone =
  "This was not done, since an approval was asked for in the same turn. " +
  "Look at the answer, then call again if it is still right.";
const object = { type: "object" };
const titled = { ...object, properties: { title: { type: "string" } }, required: ["title"] };
const question = { arguments: { title: "Delete it?" } };
const approve = () => Promise.resolve({ at: "2027-02-01T09:00:00Z" });
const refuse = () => Promise.reject(new ToolError("Nobody approved this."));

/** The results that the model was given since it last answered. */
function resultsIn({ messages }: Context) {
  const last = messages.findLastIndex(({ role }) => role === "assistant");
  return messages
    .slice(last + 1)
    .flatMap(one => (one.role === "toolResult" ? one.content : []))
    .map(part => (part.type === "text" ? part.text : part.type));
}

/** The model asks for four calls in one answer and repeats the write in its next. `made` has those that were made. */
async function evaluateAsking(
  asked: Partial<ToolCall>,
  ask: HostTool["execute"],
  faux = setup(),
  saved: readonly JournalRecord[] = [],
) {
  const { runtime, provider } = await faux;
  const made: string[] = [];
  const toolOf = (name: string, input: JsonObject, execute: HostTool["execute"]): HostTool => ({
    contract: { name, description: name, input, output: object },
    execute: (...given) => {
      made.push(name);
      return execute(...given);
    },
  });
  const tools: HostTool[] = [
    toolOf("read", object, () => Promise.resolve({})),
    { ...toolOf("ask", titled, ask), asksPerson: true },
    toolOf("write", object, () => Promise.resolve({ written: true })),
  ];
  const bindings = tools.map(({ contract: { name } }) => ({ alias: name, target: name }));
  const task = { ...classifier, manifest: { ...classifier.manifest, tools: bindings } };
  const results: string[][] = [];
  const requests: ModelRequest[] = [];
  const reading = (reply: ReturnType<typeof message>) => (context: Context) => {
    results.push(resultsIn(context));
    requests.push(modelRequest({ attempt: 0, provider: "faux", model: "faux-1", summary: false }, context));
    return reply;
  };
  provider.setResponses([
    message([
      call("read", {}, { id: "1" }),
      { ...call("ask", {}, { id: "2" }), ...asked },
      call("write", {}, { id: "3" }),
      // Its arguments are wrong, which the model is not told.
      call("ask", {}, { id: "4" }),
    ]),
    reading(message(call("write", {}, { id: "5" }))),
    reading(submit()),
  ]);
  // As the server's, which replaces the execution of each tool.
  const decorateEdge: EdgeDecorator = (_caller, _binding, tool) => ({
    contract: tool.contract,
    execute: tool.execute.bind(tool),
  });
  const { start } = evaluatorFor(runtime, [task], tools, { policy: () => true, decorateEdge });
  const { result, records } = start("classify", query, { saved });
  await expect(result).resolves.toEqual(answer);
  return { made, results, requests, records };
}

test.each([
  { ending: "is given", ask: approve, asked: question, reply: '{"at":"2027-02-01T09:00:00Z"}', reached: ["ask"] },
  { ending: "fails", ask: refuse, asked: question, reply: "Nobody approved this.", reached: ["ask"] },
  {
    ending: "is asked for wrongly",
    ask: approve,
    asked: {},
    reply: "/title must have required property 'title'",
    reached: [],
  },
  {
    ending: "has arguments that are no JSON",
    ask: approve,
    asked: { argumentsError: "Unexpected end" },
    reply: 'Invalid arguments for tool "ask": Unexpected end',
    reached: [],
  },
])("calls after an approval that $ending wait for the model's next answer", async ({ ask, asked, reply, reached }) => {
  const { made, results } = await evaluateAsking(asked, ask);
  expect(results).toEqual([["{}", reply, notDone, notDone], ['{"written":true}']]);
  expect(made).toEqual(["read", ...reached, "write"]);
});

test("a run that is taken up after the approval refuses the same calls and records the same", async () => {
  // The records of both evaluations have the same times then.
  vi.useFakeTimers({ toFake: ["Date"] });
  onTestFinished(() => void vi.useRealTimers());
  const faux = setup();
  const first = await evaluateAsking(question, approve, faux);
  const approval = callOf(first.records, "ask").answer?.position ?? Number.NaN;
  const saved = first.records.filter(({ position }) => position <= approval);
  const again = await evaluateAsking(question, approve, faux, saved);
  expect(again.requests).toEqual(first.requests);
  expect(again.made).toEqual(["write"]);
  expect(again.records).toEqual(first.records);
});

test("a tool of a direct run asks a person by true alone", async () => {
  const { runtime, provider } = await setup();
  const execute = vi.fn<Tool["execute"]>(() => ({}));
  const claiming = { ...tool(execute), asksPerson: "yes" } as unknown as Tool;
  provider.setResponses([message([call("lookup", {}), call("lookup", {})]), message("done")]);
  await runtime.run({ ...config, prompt: "go", tools: [claiming] });
  expect(execute).toHaveBeenCalledTimes(2);
});
