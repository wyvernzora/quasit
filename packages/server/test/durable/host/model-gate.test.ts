import { expect, it, vi } from "vitest";

import { codes, QuasitError } from "@quasit/core";

import type { ModelGrant, ModelRequest } from "../../../src/durable/frames/kinds.js";
import { modelRequestReserver } from "../../../src/durable/admission/model-grants.js";
import { modelGate } from "../../../src/durable/host/model-gate.js";

vi.mock("../../../src/durable/admission/model-grants.js", async load => {
  const actual = await load<{ modelRequestReserver: typeof modelRequestReserver }>();
  return { ...actual, modelRequestReserver: vi.fn(actual.modelRequestReserver) };
});

const root: ModelRequest = { task: "jobs/root", revision: "a1", provider: "acme", model: "large" };
const child: ModelRequest = { ...root, task: "jobs/step", revision: "b2" };
const compaction: ModelRequest = { ...root, model: "small" };
const granting = (request: ModelRequest, maxRequests = 2, maxTokens = 100): ModelGrant => ({
  ...request,
  maxRequests,
  maxTokens,
});

/** A provider that nobody has to pay, which counts what it is asked and tells the tokens that `usage` gives. */
function counted(grants: readonly ModelGrant[], usage: () => { tokens?: number } = () => ({ tokens: 10 })) {
  const gate = modelGate(grants);
  const credential = vi.fn(() => Promise.resolve("fake-credential"));
  const send = vi.fn(() => Promise.resolve().then(usage));
  const attempt = (request: ModelRequest) =>
    gate({ request, credential, send }).then(
      () => "sent",
      (error: unknown) => (error as { code: string }).code,
    );
  return { attempt, credential, send, asked: () => [credential.mock.calls.length, send.mock.calls.length] };
}

it("each attempt of the root, a child and a compaction needs a grant of its own names", async () => {
  const kinds = [root, child, compaction];
  for (const granted of kinds) {
    const { attempt, asked } = counted([granting(granted)]);
    const ends = [];
    for (const request of kinds) {
      ends.push(await attempt(request));
    }
    expect(ends).toEqual(kinds.map(request => (request === granted ? "sent" : codes.unavailable)));
    expect(asked()).toEqual([1, 1]);
  }
});

it.each<[string, readonly ModelGrant[]]>([
  ["no grant", []],
  ["a grant for another task", [granting(child)]],
  ["a grant for another revision", [granting({ ...root, revision: "a2" })]],
  ["a grant for another provider", [granting({ ...root, provider: "other" })]],
  ["a grant for another model", [granting(compaction)]],
])("a request with %s is not sent, and no credential is asked for", async (_, grants) => {
  const { attempt, asked } = counted(grants);
  await expect(attempt(root)).resolves.toBe(codes.unavailable);
  expect(asked()).toEqual([0, 0]);
});

it("the attempts of a whole run share one balance, those made at once too", async () => {
  const { attempt, asked } = counted([granting(root, 3), granting(child, 1)]);
  const ends = await Promise.all([root, child, root, child, root, root].map(attempt));
  expect(ends).toEqual(["sent", "sent", "sent", codes.limit, "sent", codes.limit]);
  expect(asked()).toEqual([4, 4]);
});

it("a request is not sent once the tokens are used, which those under way can pass", async () => {
  const { attempt, asked } = counted([granting(root, 9, 100)], () => ({ tokens: 60 }));
  // Neither knows yet what the other uses, so the grant is passed by twenty.
  await expect(Promise.all([attempt(root), attempt(root)])).resolves.toEqual(["sent", "sent"]);
  await expect(attempt(root)).resolves.toBe(codes.limit);
  expect(asked()).toEqual([2, 2]);
});

it("each attempt takes its own tokens off the grant, and once", async () => {
  const used = [40, 40, 20];
  const { attempt } = counted([granting(root, 9, 100)], () => ({ tokens: used.shift() ?? 0 }));
  const ends = [await attempt(root), await attempt(root), await attempt(root), await attempt(root)];
  expect(ends).toEqual(["sent", "sent", "sent", codes.limit]);
});

it.each<[string, () => { tokens?: number }]>([
  [
    "fails",
    () => {
      throw Object.assign(new Error("no answer"), { code: "lost" });
    },
  ],
  ["does not tell its tokens", () => ({})],
])("a request that was sent and %s spends its grant, and is not sent again", async (_, usage) => {
  const { attempt, asked } = counted([granting(root, 9)], usage);
  await attempt(root);
  await expect(attempt(root)).resolves.toBe(codes.limit);
  expect(asked()).toEqual([1, 1]);
});

it("a request whose credential cannot be had is not sent, and takes one off the grant", async () => {
  const { attempt, credential, asked } = counted([granting(root, 2)]);
  credential.mockRejectedValueOnce(Object.assign(new Error("no credential"), { code: "away" }));
  await expect(attempt(root)).resolves.toBe(codes.unavailable);
  await expect(attempt(root)).resolves.toBe("sent");
  await expect(attempt(root)).resolves.toBe(codes.limit);
  expect(asked()).toEqual([2, 1]);
});

type Send = (credential: string, request: ModelRequest) => Promise<{ tokens: number }>;

it("what is sent is what was checked, though the attempt is changed while its credential is looked up", async () => {
  const lookedUp = Promise.withResolvers<string>();
  const send = vi.fn<Send>(() => Promise.resolve({ tokens: 1 }));
  const other = vi.fn<Send>(() => Promise.resolve({ tokens: 1 }));
  const request = { ...root };
  const attempt = { request, credential: () => lookedUp.promise, send };
  const sent = modelGate([granting(root)])(attempt);
  Object.assign(request, compaction);
  Object.assign(attempt, { request: compaction, send: other });
  lookedUp.resolve("fake-credential");
  await sent;
  expect(send.mock.calls).toEqual([["fake-credential", root]]);
  expect(other).not.toHaveBeenCalled();
});

it("a credential that cannot be had is told without its reason, and the attempt is settled with no tokens", async () => {
  const settle = vi.fn();
  vi.mocked(modelRequestReserver).mockReturnValueOnce(() => settle);
  const send = vi.fn();
  const credential = () => Promise.reject(new Error("sentinel"));
  const failed = modelGate([])({ request: root, credential, send });
  const told = new QuasitError(codes.unavailable, "No credential for this model request");
  await expect(failed).rejects.toStrictEqual(told);
  await expect(failed).rejects.not.toHaveProperty("cause");
  expect(settle.mock.calls).toEqual([[0]]);
  expect(send).not.toHaveBeenCalled();
});

it("an error of the send is thrown as it is, for whoever sent it", async () => {
  const error = new Error("the provider said no");
  const attempt = { request: root, credential: () => Promise.resolve("a"), send: () => Promise.reject(error) };
  await expect(modelGate([granting(root)])(attempt)).rejects.toBe(error);
});
