import { type CraftedStep, stepsOf } from "./crafted.ts";

/** Epoch milliseconds. */
export const at = Date.parse("2026-12-27T09:00:00.000Z");

/** What only one who may see the conversation, or the inputs and outputs, is told. */
export const conversation = "sentinel-conversation";
export const payload = "sentinel-payload";

export const steps = stepsOf({ target: "root", revision: "root", input: { note: payload } });
export const entered = { 1: steps.task("0"), 2: steps.enter("0") };
export const unanswered = { ...entered, 3: steps.call("0/0") };

/** What the one request to a model used. */
export const used = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, complete: true };

const asking = { path: "0/0", subject: { target: "p/m", leaf: true, input: {} } } as const;
const request = { attempt: 0, provider: "p", model: "m", summary: false, kept: 0 };
const call = { type: "toolCall", id: conversation, name: "look", arguments: {} };
const response = { role: "assistant", stopReason: "toolUse", content: [call] };
/** What is saved of a call for the server alone. */
export const operation = {
  ...{ at, order: 0, input: "a".repeat(64) },
  outcome: { status: "succeeded", digest: "b".repeat(64) },
};
const report = { status: "failed", error: "tool", message: "sentinel-private", errorText: payload };

/** The steps of a run that succeeded, with one of each that is recorded of content. */
export const telling: Record<number, CraftedStep> = {
  ...entered,
  3: { kind: "ask", ...asking, body: { at, ...request, messages: [{ role: "user", content: conversation }] } },
  4: {
    ...{ kind: "answer", ...asking },
    body: { at, status: "succeeded", requests: 1, usage: used, output: { response } },
  },
  5: steps.call("0/1"),
  6: { ...steps.result("0/1", {}), body: { at, chargedBytes: 0, operation, ...report } },
  7: steps.close("0", { note: payload }),
};
