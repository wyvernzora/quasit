import { expect, it } from "vitest";

import { acceptStart } from "../../../../src/saved/start/command/accept.js";
import { requestIdOf } from "../../../../src/store/saved/receipts/request-id.js";
import { BodyReader } from "../../../../src/saved/input/reader.js";
import { producer } from "../../../support/saved/body-streams.js";
import { authority, requestWindow } from "../../../support/saved/saving.js";

const task = { kind: "task", taskId: "t1", input: { tone: "kind" } };
const grant = { taskId: "t1", version: "v1", provider: "a", model: "b", maxRequests: 1, maxTokens: 1 };
const target = { kind: "connection", id: "c1", tool: "send" };
const test = {
  ...{ kind: "test", snapshotId: "d1", validationId: "e1", root: "t1" },
  ...{ may: { live: [target], modelGrants: [grant] }, given: { caseId: "k1" } },
};
const answers = [{ target, kind: "mock", output: { sent: true } }];

const accepted = (start: unknown, changed: object = {}) => {
  const requestId = requestIdOf(requestWindow, "nonce-1");
  const body = { installationId: authority.installationId, restoreEpoch: "1", requestId, start, ...changed };
  const { stream } = producer([JSON.stringify(body)]);
  return acceptStart(new BodyReader(), { signal: new AbortController().signal, stream }, authority);
};

it("accepts each start that somebody can ask for as it was sent", async () => {
  for (const start of [
    task,
    { kind: "workflow", workflowId: "w1" },
    test,
    { ...test, given: { input: {}, answers } },
  ]) {
    const { request, receipt } = await accepted(start);
    expect(request.start).toEqual(start);
    expect(receipt).toMatchObject({ principal: authority.principal, operation: "start" });
  }
});

it.each<[string, string, unknown, object?]>([
  // Nobody says who asks, and nobody asks for what starts by itself.
  ["malformed", "/start", { ...task, actor: "another@example.test" }],
  ["malformed", "/start", { kind: "schedule", workflowId: "w1", at: 1 }],
  ["malformed", "/start/taskId", { ...task, taskId: "t\0" }],
  ["malformed", "/start/given", { ...test, given: { caseId: "k1", input: {} } }],
  ["malformed", "/start/may/modelGrants/0", { ...test, may: { live: [], modelGrants: [{ ...grant, other: 1 }] } }],
  ["malformed", "/start/given/answers", { ...test, given: { input: {}, answers: [...answers, ...answers] } }],
  ["malformed", "/requestId", task, { restoreEpoch: "2" }],
  ["inexact_number", "/start", { ...task, input: { n: 2 ** 60 } }],
  ["installation", "/installationId", task, { installationId: "i2" }],
])("refuses a request that is %s at %s", async (reason, pointer, start, changed) => {
  const refusal: unknown = await accepted(start, changed).catch((error: unknown) => error);
  expect(refusal).toMatchObject({ name: "StartRefusal", code: "invalid", reason });
  const found = (refusal as { pointer: string }).pointer;
  // For a value of several forms, the schema tells the whole of it.
  expect(pointer.startsWith(found) && found.length > 0).toBe(true);
});
