import { expect, it } from "vitest";

import type { Json } from "@quasit/core";

import { encodeJson } from "../../../src/durable/encode-json.js";
import type { FrameBodies, FrameKind } from "../../../src/durable/frames/kinds.js";
import { frameVersion, openFrame, sealFrame } from "../../../src/durable/frames/seal.js";
import { sealRecord } from "../../../src/durable/sealed-record.js";
import { fakeRing } from "../../support/durable/fake-ring.js";
import { refusal } from "../../support/durable/refused.js";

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
const digest = "A".repeat(43);
const sha256 = "0123456789abcdef".repeat(4);
const snapshot = { tasks: [sha256] };
const test = { live: ["kv/*"], answers: { "jobs/two": [{ input: value, output: {} }, { output: value }] } };

const retry = { at, reason: "provider" } as const;
const bodies: { [K in FrameKind]: FrameBodies[K][] } = {
  envelope: [
    { task: "jobs/one", input: value, snapshot },
    { task: "jobs/one", input: value, test: {}, snapshot: { commit: sha256.slice(24), ...snapshot } },
    { task: "jobs/one", input: value, test, snapshot: { commit: sha256, overlayDigest: sha256, ...snapshot } },
  ],
  open: [
    { at, name: "kv/get", driver: "host" },
    {
      at,
      queuedAt: at - 1,
      name: "jobs/two",
      driver: "typescript",
      revision: "r1",
      readOnly: true,
      mode: "pinned",
      unlisted: true,
      input: value,
    },
  ],
  result: [
    { at, status: "succeeded", output: value },
    { at, status: "failed", error: "tool", errorText: "what the tool said" },
    { at, status: "cancelled", error: "cancelled" },
  ],
  close: [
    { at, status: "succeeded", output: value, usage },
    { at, status: "failed", error: "limit", usage: { input: 1, complete: false } },
  ],
  message: [
    { at, message: { role: "system", text: "a" } },
    { at, message: { role: "user", text: "" } },
    {
      at,
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "b" },
          { type: "toolCall", id: "1", name: "kv", arguments: value, malformed: true },
        ],
        stopReason: "toolUse",
        usage,
      },
    },
    { at, message: { role: "tool", callId: "1", name: "kv", text: "c", isError: false } },
  ],
  retry: [retry],
  end: [{ at, calls: 0, resultDigest: digest }],
};
const cases = (Object.keys(bodies) as FrameKind[]).flatMap(kind => bodies[kind].map(body => [kind, body] as const));

/** A sealed frame of any content, as only a writer other than `sealFrame` would make. */
function sealAnything(frame: unknown, kind: FrameKind = "open") {
  const place = { lineage: sealing.lineage, path, kind, version: frameVersion };
  return sealRecord(JSON.stringify(frame), place, { keys: fakeRing, maxBytes: 10_000 });
}

const openRefusal = (sealed: string, kind: FrameKind = "open") => refusal(openFrame(sealed, { kind, path }, sealing));

it.each(cases)("a frame of kind %s comes back as it was", async (kind, body) => {
  const opened = await openFrame(await sealFrame({ kind, path }, body, sealing), { kind, path }, sealing);
  expect(opened).toEqual(body);
  // Key order too, which `toEqual` does not compare.
  const text = (of: unknown) => encodeJson(of as Json, 10_000);
  expect(text(opened)).toBe(text(body));
});

it("a frame does not open as another kind, at another path or for another lineage", async () => {
  const sealed = await sealFrame({ kind: "open", path }, { at, name: "a", driver: "host" }, sealing);
  expect((await openRefusal(sealed, "close")).code).toBe("record_unreadable");
  expect((await refusal(openFrame(sealed, { kind: "open", path: "0" }, sealing))).code).toBe("record_unreadable");
  const fork = { ...sealing, lineage: "run-2" };
  expect((await refusal(openFrame(sealed, { kind: "open", path }, fork))).code).toBe("record_unreadable");
});

const head = { kind: "open", version: 1, path };

it.each([
  ["kind", { ...head, kind: "sentinel" }],
  ["version", { ...head, version: 2 }],
  ["version", { kind: "open", path }],
  ["path", { ...head, path: "0/sentinel" }],
])("a frame that says it has another %s than it was sealed for is refused", async (member, frame) => {
  const refused = await openRefusal(await sealAnything({ ...frame, body: bodies.open[0] }));
  expect(refused.message).toBe(`record_mismatch: ${member}`);
});

it.each([
  ["open", { sentinel: 1 }],
  ["open", { at, name: { sentinel: 1 }, driver: "host" }],
  ["open", { at, name: "a", driver: "host", sentinel: 1 }],
  ["open", { at, name: "a", driver: "host", readOnly: false }],
  ["open", { at, name: "a", driver: "host", input: "sentinel" }],
  ["result", { at, status: "sentinel" }],
  ["result", { at, status: "succeeded" }],
  ["result", { at, status: "succeeded", output: {}, error: "tool" }],
  ["result", { at, status: "failed", error: "sentinel" }],
  ["close", { at, status: "failed", error: "tool", errorText: "sentinel" }],
  ["close", { at, status: "succeeded", output: {}, usage: { complete: true } }],
  ["message", { at, message: { role: "sentinel" } }],
  ["message", { at, message: { role: "assistant", content: [{ type: "sentinel" }], stopReason: "stop" } }],
  ["retry", { at, reason: "sentinel" }],
  ["end", { at, calls: -1, resultDigest: digest }],
  ["end", { at, calls: 1, resultDigest: "sentinel" }],
  ["envelope", { task: "sentinel", input: {} }],
  ["envelope", { task: "sentinel", input: {}, snapshot: { ...snapshot, overlayDigest: sha256 } }],
  ["envelope", { task: "a", input: {}, snapshot: { tasks: [sha256, "sentinel"] } }],
  ["envelope", { task: "a", input: {}, snapshot: { tasks: [sha256.toUpperCase()] } }],
  ["envelope", { task: "a", input: {}, snapshot: { tasks: [sha256 + "0"] } }],
  ["envelope", { task: "a", input: {}, snapshot: { tasks: { sentinel: sha256 } } }],
  ["envelope", { task: "a", input: {}, test: {}, snapshot: { ...snapshot, overlayDigest: "sentinel" } }],
] as const)("a %s frame of the body %o is refused without a word of it", async (kind, body) => {
  const read = await openRefusal(await sealAnything({ ...head, kind, body }, kind), kind);
  const written = await refusal(sealFrame({ kind, path }, body as never, sealing));
  for (const refused of [read, written]) {
    expect(refused.code).toBe("record_invalid");
    expect(refused.message).toMatch(/^record_invalid: #\//);
    expect(refused.message + String(refused.stack) + JSON.stringify(refused)).not.toContain("sentinel");
    expect(refused.cause).toBeUndefined();
  }
});

it("a frame is checked as it is stored, without a member that its text leaves out", async () => {
  const own = { input: { value: {}, enumerable: true }, snapshot: { value: snapshot, enumerable: true } };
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
    const refused = await refusal(sealFrame({ kind: "retry", path: wrong }, retry, sealing));
    expect(refused.message).toBe("record_invalid: #/properties/path/pattern");
  }
});

it("a frame's ceiling holds for writing and reading", async () => {
  const body = { task: "a", input: { text: "x".repeat(1000) }, snapshot };
  const small = { ...sealing, maxBytes: 1000 };
  const at0 = { kind: "envelope", path: "0" } as const;
  expect((await refusal(sealFrame(at0, body, small))).code).toBe("record_too_large");
  const sealed = await sealFrame(at0, body, sealing);
  expect((await refusal(openFrame(sealed, at0, small))).code).toBe("record_too_large");
});
