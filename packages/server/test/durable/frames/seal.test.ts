import { expect, it } from "vitest";

import { limitsFor } from "@quasit/core";

import type { FrameBodies, FrameKind } from "../../../src/durable/frames/kinds.js";
import { frameVersion, openFrame, sealFrame } from "../../../src/durable/frames/seal.js";
import { sealRecord } from "../../../src/durable/sealed-record.js";
import { bare } from "../../support/durable/bare.js";
import { fakeRing } from "../../support/durable/fake-ring.js";
import { refusal } from "../../support/durable/refused.js";
import { liveBody, testBody } from "../../support/saved/made-up-selectors.js";

const sealing = { keys: fakeRing, lineage: "run-1", maxBytes: 100_000 };
const path = "0/10/2";
const at = 1767225600000;
const usage = {
  input: 1,
  output: 2,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 3,
  reasoning: 1,
  complete: true,
} as const;
const value = { b: [0, null], a: "text" };
const sha256 = "0123456789abcdef".repeat(4);
const limits = limitsFor();
const pin = { revision: sha256, digest: sha256 };
const snapshot = { tasks: [pin] };
const wrongPin = { ...pin, digest: sha256.toUpperCase() };
const { terms: none } = bare;
const names = { task: "jobs/two", revision: "a", provider: "acme", model: "large" };
const modelGrant = { ...names, maxRequests: 1, maxTokens: Number.MAX_SAFE_INTEGER };
const test = {
  live: ["kv/get"],
  answers: { "jobs/two": [{ input: value, output: {} }, { output: value }] },
  modelGrants: [modelGrant, { ...modelGrant, model: "small" }],
};

const contract = { name: "kv/get", description: "Read", input: { type: "object", default: -0 }, output: {} };
const strictTool = { contract, driver: "host", schemaTier: "strict", readOnly: true } as const;
const foreignTool = { contract: { ...contract, name: "a" }, driver: "mcp", schemaTier: "foreign" } as const;
const grant = { callerRevision: sha256, alias: "read", target: "kv/get", allowed: true };
const terms = {
  state: "private" as const,
  hosts: [strictTool, foreignTool],
  grants: [grant, { ...grant, alias: "again", allowed: false }],
  sources: [
    { name: "tickets", identity: sha256 },
    { name: "gone", identity: null },
  ],
};

const lease = { key: "\u0000", id: "00000000-0000-4000-8000-00000000000a" };
const win = { ...lease, expiresAt: at + 1000, position: 999 };
const receipt = { at, order: 0, input: sha256, outcome: { status: "succeeded", digest: sha256 } } as const;

const ask = { attempt: 0, provider: "acme", model: "large", summary: false, kept: 0, messages: [] } as const;
const bodies: { [K in FrameKind]: FrameBodies[K][] } = {
  envelope: [
    {
      task: "jobs/one",
      input: value,
      test: { live: [], answers: {}, modelGrants: [] },
      limits,
      snapshot: { commit: sha256.slice(24), ...snapshot },
      terms: none,
    },
    {
      task: "jobs/one",
      input: value,
      test,
      limits,
      snapshot: { commit: sha256, overlayDigest: sha256, ...snapshot },
      terms,
    },
  ],
  run: [liveBody, testBody],
  discovery: [
    { at, listing: [] },
    {
      at,
      listing: [
        { name: "b", status: "unavailable" },
        { name: "a", status: "listed", tools: [foreignTool, strictTool], grants: terms.grants },
        { name: "none", status: "listed", tools: [], grants: [] },
      ],
    },
  ],
  open: [
    { at, name: "kv/get", driver: "host" },
    {
      at,
      name: "jobs/two",
      driver: "typescript",
      revision: "r1",
      readOnly: true,
      mode: "pinned",
      unlisted: true,
      input: value,
    },
    { at, name: "jobs/two", driver: "typescript", revision: "r1", timeRefusal: true },
  ],
  enter: [{ at, deadlineAt: at + 1000 }],
  result: [
    { at, status: "succeeded", output: value, chargedBytes: 12 },
    { at, status: "succeeded", output: value, chargedBytes: 12, operation: receipt },
    { at, status: "succeeded", output: {}, chargedBytes: 2, operation: { ...receipt, released: [lease] } },
    {
      ...{ at, status: "failed", error: "limit", message: "Exceeded maxBytes", chargedBytes: 0 },
      operation: { ...receipt, acquired: [win, { ...win, key: "b" }] },
    },
    {
      ...{ at, status: "failed", error: "tool", message: "", errorText: "why", chargedBytes: 3 },
      operation: { ...receipt, outcome: { status: "failed", error: "tool" } },
    },
    { at, status: "cancelled", error: "cancelled", message: "", chargedBytes: 0, handedOff: true },
  ],
  close: [
    { at, status: "succeeded", output: value },
    { at, status: "failed", error: "limit", message: "Task failed: a" },
  ],
  ask: [
    { at, ...ask, retry: "provider", head: { options: { reasoning: "low" }, systemPrompt: "a", tools: [value] } },
    { at, ...ask, attempt: 1, summary: true, head: { options: {} }, kept: 2, messages: [value] },
    { at, ...ask },
  ],
  answer: [
    { at, status: "succeeded", output: { response: value }, requests: 1, usage },
    {
      ...{ at, status: "succeeded", requests: 1, usage: { complete: false } },
      output: { response: {}, failure: { category: "other", overflow: true, retryable: true } },
    },
    { at, status: "succeeded", output: { unsent: "connection" }, requests: 1 },
    { at, status: "succeeded", output: { lost: true }, requests: 1, usage: { complete: false } },
    { at, status: "cancelled", error: "cancelled", message: "", requests: 1, handedOff: true },
  ],
};
const cases = (Object.keys(bodies) as FrameKind[]).flatMap(kind => bodies[kind].map(body => [kind, body] as const));

/** A sealed frame of any content, as only a writer other than `sealFrame` would make. */
function sealAnything(frame: unknown, kind: FrameKind = "open") {
  const place = { lineage: sealing.lineage, path, kind, version: frameVersion };
  return sealRecord(JSON.stringify(frame), place, { keys: fakeRing, maxBytes: 10_000 });
}

const openRefusal = (sealed: string, kind: FrameKind = "open") => refusal(openFrame(sealed, { kind, path }, sealing));

/** To the sign of a zero, which the text does not have, and the order of names, which the comparison does not see. */
async function comesBack(kind: FrameKind, body: object) {
  const opened = await openFrame(await sealFrame({ kind, path }, body as never, sealing), { kind, path }, sealing);
  expect(opened).toStrictEqual(body);
  expect(JSON.stringify(opened)).toBe(JSON.stringify(body));
}

it.each(cases)("a frame of kind %s comes back as it was", comesBack);

const zeros = { positive: 0, negative: -0, listed: [-0, 0] };
const text = '\ud800 \u0000 \u001f " \\ \u2028 é 😀';
const message = "\u0000".repeat(1024);

it.each<[string, FrameKind, object]>([
  ["an open", "open", { at, name: text, driver: "host", input: { zeros, [text]: text } }],
  ["the open of a call with an input that is no object", "open", { at, name: "a", driver: "host", input: [-0] }],
  ["a result", "result", { at, status: "succeeded", output: { zeros, [text]: text }, chargedBytes: 0 }],
  [
    "a refused call's result",
    "result",
    { at, status: "failed", error: "limit", message, chargedBytes: Number.MAX_SAFE_INTEGER },
  ],
  [
    "the longest text that a tool reports",
    "result",
    { at, status: "failed", error: "tool", message: "", errorText: "😀".repeat(512), chargedBytes: 2048 },
  ],
])("%s comes back exactly, to the sign of a zero and a lone surrogate", (_, kind, body) => comesBack(kind, body));

it("a frame does not open as another kind, at another path or for another lineage", async () => {
  const sealed = await sealFrame({ kind: "open", path }, { at, name: "a", driver: "host" }, sealing);
  expect((await openRefusal(sealed, "close")).code).toBe("record_unreadable");
  expect((await refusal(openFrame(sealed, { kind: "open", path: "0" }, sealing))).code).toBe("record_unreadable");
  const fork = { ...sealing, lineage: "run-2" };
  expect((await refusal(openFrame(sealed, { kind: "open", path }, fork))).code).toBe("record_unreadable");
});

const head = { kind: "open", version: frameVersion, path };

it.each([
  ["kind", { ...head, kind: "sentinel" }],
  ["version", { ...head, version: frameVersion + 1 }],
  ["path", { ...head, path: "0/sentinel" }],
])("a frame that says it has another %s than it was sealed for is refused", async (member, frame) => {
  const refused = await openRefusal(await sealAnything({ ...frame, body: bodies.open[0] }));
  expect(refused.message).toBe(`record_mismatch: ${member}`);
});

const answered = { output: {} };
const wrongRules: object[] = [
  { live: ["sentinel/*"] },
  { answers: { sentinel: [answered, answered] } },
  ...[{ revision: "*" }, { maxRequests: 0 }].map(wrong => ({ modelGrants: [{ ...modelGrant, ...wrong }] })),
];
const wrongTerms: object[] = [
  { state: "sentinel" },
  { hosts: [strictTool, { ...foreignTool, contract }] },
  { grants: [grant, { ...grant, target: "sentinel", allowed: false }] },
  {
    sources: [
      { name: "sentinel", identity: null },
      { name: "sentinel", identity: sha256 },
    ],
  },
];

const wrongReceipts: unknown[] = [
  { ...receipt, sentinel: 1 },
  { ...receipt, acquired: [win, { ...win, position: 1 }] },
];

const source = { name: "a", status: "listed", tools: [strictTool], grants: [grant] };
const wrongListings: unknown[][] = [
  [source, { name: "a", status: "unavailable" }],
  [{ ...source, grants: [grant, { ...grant, allowed: false }] }],
];

it.each([
  ...wrongListings.map(listing => ["discovery", { at, listing }]),
  ["open", { at, name: "a", driver: "host", sentinel: 1 }],
  ["enter", { at }],
  ["result", { at, status: "succeeded", output: "sentinel", chargedBytes: 2 }],
  ["result", { at, status: "failed", error: "tool", message: "sentinel".repeat(129), chargedBytes: 2 }],
  ["result", { at, status: "cancelled", error: "cancelled", message: "", errorText: "sentinel", chargedBytes: 8 }],
  // Each is two units of UTF-16 and one code point.
  ["result", { at, status: "failed", error: "tool", message: "", errorText: "😀".repeat(513), chargedBytes: 2052 }],
  ["result", { at, status: "failed", error: "tool", message: "", chargedBytes: 0, handedOff: true }],
  ...wrongReceipts.map(operation => ["result", { at, status: "succeeded", output: {}, chargedBytes: 2, operation }]),
  ["close", { at, status: "failed", error: "tool", message: "", errorText: "sentinel" }],
  ["ask", { at, ...ask, retry: "sentinel" }],
  ["answer", { at, status: "succeeded", output: { response: {}, lost: true }, requests: 1 }],
  ["answer", { at, status: "failed", error: "tool", message: "", requests: 1, handedOff: true }],
  ["envelope", { task: "sentinel", input: {}, limits, snapshot: { ...snapshot, overlayDigest: sha256 }, terms: none }],
  ["envelope", { task: "sentinel", input: {}, limits, snapshot }],
  ["envelope", { task: "a", input: {}, limits, snapshot: { tasks: [pin, wrongPin] }, terms: none }],
  ...wrongRules.map(wrong => [
    "envelope",
    { task: "a", input: {}, limits, test: { ...test, ...wrong }, snapshot, terms: none },
  ]),
  ...wrongTerms.map(wrong => ["envelope", { task: "a", input: {}, limits, snapshot, terms: { ...terms, ...wrong } }]),
] as [FrameKind, object][])("a %s frame of the body %o is refused without a word of it", async (kind, body) => {
  const read = await openRefusal(await sealAnything({ ...head, kind, body }, kind), kind);
  const written = await refusal(sealFrame({ kind, path }, body as never, sealing));
  for (const refused of [read, written]) {
    expect(refused.code).toBe("record_invalid");
    expect(refused.message).toMatch(/^record_invalid: #\//);
    expect(refused.message + String(refused.stack) + JSON.stringify(refused)).not.toContain("sentinel");
    expect(refused.cause).toBeUndefined();
  }
});

it("the open of the root cannot say that it was refused for time", async () => {
  const body = { at, name: "a", driver: "host", input: {}, timeRefusal: true } as const;
  const root = { kind: "open", path: "0" } as const;
  expect((await refusal(sealFrame(root, body, sealing))).message).toBe("record_invalid: #/not");
  const place = { lineage: sealing.lineage, ...root, version: frameVersion };
  const forged = await sealRecord(JSON.stringify({ ...root, version: frameVersion, body }), place, sealing);
  expect((await refusal(openFrame(forged, root, sealing))).message).toBe("record_invalid: #/not");
});

it.each([0.5, 67_108_865])("an envelope whose limit of bytes is %d is refused", async maxBytes => {
  const body = { task: "a", input: {}, limits: { ...limits, maxBytes }, snapshot, terms };
  const refused = await openRefusal(await sealAnything({ ...head, kind: "envelope", body }, "envelope"), "envelope");
  expect(refused.message).toContain("/limits/properties/maxBytes/");
});

it("a frame is checked as it is stored, without a member that its text leaves out", async () => {
  const own = {
    input: { value: {}, enumerable: true },
    limits: { value: limits, enumerable: true },
    snapshot: { value: snapshot, enumerable: true },
    terms: { value: terms, enumerable: true },
  };
  const inherited = Object.create({ task: "jobs/one" }, own) as never;
  const refused = await refusal(sealFrame({ kind: "envelope", path }, inherited, sealing));
  expect(refused.message).toBe("record_invalid: #/properties/body/required");
});

it("a record that is not JSON, or not a frame, is refused without a word of it", async () => {
  const place = { lineage: sealing.lineage, path, kind: "open", version: frameVersion };
  for (const text of ["sentinel", '"sentinel"', "null"]) {
    const refused = await openRefusal(await sealRecord(text, place, { keys: fakeRing, maxBytes: 100 }));
    expect(refused.message).toBe("record_invalid: not a JSON object");
  }
});

it("a frame at a path that is none is refused without a word of it", async () => {
  for (const wrong of ["", "1", "0/", "0/01", "0/sentinel", "0\n"]) {
    const refused = await refusal(sealFrame({ kind: "ask", path: wrong }, { at, ...ask }, sealing));
    expect(refused.message).toBe("record_invalid: #/properties/path/pattern");
  }
});

it("a frame's ceiling holds for writing and reading", async () => {
  const body = { task: "a", input: { text: "x".repeat(1000) }, limits, snapshot, terms };
  const small = { ...sealing, maxBytes: 1000 };
  const at0 = { kind: "envelope", path: "0" } as const;
  expect((await refusal(sealFrame(at0, body, small))).code).toBe("record_too_large");
  const sealed = await sealFrame(at0, body, sealing);
  expect((await refusal(openFrame(sealed, at0, small))).code).toBe("record_too_large");
  // The steps of a request to a model have one of their own.
  const answer = { at, status: "succeeded", output: { response: body.input }, requests: 1 } as const;
  const answered = { kind: "answer", path: "0/0" } as const;
  expect(await openFrame(await sealFrame(answered, answer, small), answered, small)).toEqual(answer);
});
