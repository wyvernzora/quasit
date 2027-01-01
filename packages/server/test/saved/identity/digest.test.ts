import { createHash } from "node:crypto";

import { expect, it } from "vitest";

import type { ToolBinding } from "@quasit/core";

import { authoredDigest, executionDigest, productsDigest } from "../../../src/saved/identity/digest.js";
import type { Digest, ObjectId, VersionId } from "../../../src/saved/identity/ids.js";
import { projectSet } from "../../../src/saved/link/project.js";
import { linkSet } from "../../../src/saved/link/resolve.js";
import type { Link } from "../../../src/saved/link/target.js";
import { subjectParts } from "../../support/saved/subjects.js";

const pinned: Omit<ToolBinding, "target"> = {
  alias: "fetch",
  revision: "f".repeat(64),
  expected: { input: { type: "object" }, output: { type: "object", required: ["b", "a"] } },
  with: { offset: -0, limit: 1 },
};
const written = ["description: Made up", "export default 1"];

/** A task that binds the built-in `kv/get` as given, projected. */
function projected(binding = pinned, parts = written, product = "0".repeat(64)) {
  const task = {
    id: "a" as ObjectId,
    version: "v1" as VersionId,
    name: "main",
    parts: parts.map(part => Buffer.from(part)),
    product: product as Digest,
    tools: [{ ...binding, link: { select: "kv/get" } }],
  };
  const builtins = [{ id: "get" as ObjectId, name: "kv/get" }];
  const [projection] = projectSet(linkSet({ tasks: [task], builtins, connections: [] }));
  if (projection?.state !== "whole") {
    throw new Error("Expected a whole projection");
  }
  return projection;
}

it("a projected binding keeps its pins, and the same inputs give the same digests", () => {
  const { tools, authored, execution } = projected();
  // Vitest's equality tells -0 from 0.
  expect(tools).toStrictEqual([{ binding: { ...pinned, target: "kv/get" }, target: { kind: "builtin", id: "get" } }]);
  expect(Object.keys(tools[0]?.binding.with ?? {})).toEqual(["offset", "limit"]);
  expect([authored, execution]).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), expect.not.stringMatching(authored)]);
  expect(projected(structuredClone(pinned))).toEqual(projected());
});

it.each<[string, ReturnType<typeof projected>]>([
  ["revision", projected({ ...pinned, revision: "e".repeat(64) })],
  ["prepared product", projected(pinned, written, "1".repeat(64))],
])("another %s changes what is executed and not what was authored", (_, other) => {
  expect(other.execution).not.toBe(projected().execution);
  expect(other.authored).toBe(projected().authored);
});

it("where one authored part ends is part of what was authored", () => {
  const moved = projected(pinned, ["description: Made upexport", " default 1"]);
  expect(moved.authored).not.toBe(projected().authored);
  expect(moved.execution).not.toBe(projected().execution);
});

const linked = (target: Link["target"], spelling = "x/y", alias = "call") =>
  authoredDigest([], [{ alias, link: { spelling, target } }]);
const id = (text: string) => text as ObjectId;
const remote = { kind: "connection", id: id("one"), tool: "list" } as const;

it.each<[string, Digest, Digest]>([
  ["task", linked({ kind: "task", id: id("one") }), linked({ kind: "task", id: id("two") })],
  ["kind of target", linked({ kind: "task", id: id("one") }), linked({ kind: "builtin", id: id("one") })],
  ["tool of a connection", linked(remote), linked({ ...remote, tool: "get" })],
])("a link to another %s is part of what was authored", (_, one, other) => {
  expect(other).not.toBe(one);
});

const binding = { ...pinned, target: "kv/get" };
const zeros = "0".repeat(64) as Digest;
const executed = { authored: zeros, product: zeros, name: "main", bindings: [binding] };

it.each([
  ["name of the task", { ...executed, name: "other" }],
  ["alias", { ...executed, bindings: [{ ...binding, alias: "other" }] }],
])("another %s is another execution", (_, other) => {
  expect(executionDigest(other)).not.toBe(executionDigest(executed));
});

it("what a set was prepared to is digested as it always was, in any order", () => {
  const { tasks } = subjectParts({ kind: "review" });
  const row = (name: string) => `["${name}","${name}-v1","${zeros}","typescript","typescript-1","${zeros}"]`;
  const text = `["quasit saved products",1,[${row("a")},${row("b")}]]`;
  const stored = createHash("sha256").update(text).digest("hex");
  expect(productsDigest(tasks)).toBe(stored);
  expect(productsDigest(tasks.toReversed())).toBe(stored);
});
