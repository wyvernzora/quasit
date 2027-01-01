import { expect, it, vi } from "vitest";

import { codes, type Invocation, type TaskRevision } from "@quasit/core";
import type { InferenceInvocation, ModelRequest } from "@quasit/driver-inference";

import { allowanceFor } from "../../../dist/durable/admission/model-grants.js";
import { maxModelBytes } from "../../../dist/durable/journal/ceilings.js";
import { type AskingModels, recordedInference } from "../../../dist/durable/models/recorder.js";

type Attempt = Parameters<typeof recordedInference>[2];

const named = { provider: "anthropic", model: "claude-haiku-4-5" };
const request: ModelRequest = { ...named, attempt: 0, summary: false, options: {}, messages: [] };
const grant = { ...named, task: "jobs/root", revision: "r1", maxRequests: 1, maxTokens: 10 };
const contract = { name: "jobs/root" } as Parameters<Parameters<typeof recordedInference>[0]["open"]>[1];
const task = { revision: "r1", manifest: contract } as unknown as TaskRevision;

it.each([
  { what: "larger than what can be recorded", messages: ["x".repeat(maxModelBytes)], code: codes.limit },
  { what: "that no grant of a test run names", model: "other", code: codes.unavailable },
])("a request $what has no step and is not sent", async ({ code, ...given }) => {
  const driver = { versions: [1], open: vi.fn(), close: vi.fn() };
  const allowanceOf: AskingModels["allowanceOf"] = asked =>
    allowanceFor([grant], { ...named, ...asked, task: "jobs/root", revision: "r1" });
  const asking = { tasks: new Map([["jobs/root", task]]), allowanceOf } as unknown as AskingModels;
  const ask = vi.fn(() => Promise.resolve({}));
  const send = vi.fn(() => Promise.resolve({}));
  await recordedInference(driver, asking, {} as Attempt).open({} as never, contract, { ask } as unknown as Invocation);
  const { recorder } = driver.open.mock.calls[0]?.[2] as InferenceInvocation;
  await recorder?.record(request, send);
  expect(ask).toHaveBeenCalledOnce();
  await expect(recorder?.record({ ...request, ...given }, send)).rejects.toMatchObject({ code });
  expect([ask.mock.calls.length, send.mock.calls.length]).toEqual([1, 0]);
});
