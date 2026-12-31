import { expect, test } from "vitest";

import { type CheckContext, contextIdOf } from "../../../src/saved/check/context.js";
import type { Digest } from "../../../src/saved/identity/ids.js";
import { id } from "../../support/saved/saving.js";

const digest = (digit: string) => digit.repeat(64) as Digest;

const mail = { id: id("c1"), name: "mail", destination: "https://mail.example.test", contracts: "1" };
const chat = { id: id("c2"), name: "chat", destination: "https://chat.example.test", contracts: "1" };
const untested: CheckContext = {
  settings: { id: "s1", digest: "d1" },
  generations: { policy: "1", permissions: "1", credentials: "1", builtins: "1" },
  builtins: [
    { id: id("b1"), name: "kv/get" },
    { id: id("b2"), name: "kv/set" },
  ],
  connections: [mail, chat],
};
const context: CheckContext = { ...untested, test: { permissions: digest("1"), fixtures: digest("2") } };

test.each<[string, CheckContext]>([
  ["settings version", { ...context, settings: { id: "s2", digest: "d1" } }],
  ["settings content", { ...context, settings: { id: "s1", digest: "d2" } }],
  ["policy", { ...context, generations: { ...context.generations, policy: "2" } }],
  ["permissions", { ...context, generations: { ...context.generations, permissions: "2" } }],
  ["credentials", { ...context, generations: { ...context.generations, credentials: "2" } }],
  ["built-in contracts", { ...context, generations: { ...context.generations, builtins: "2" } }],
  ["built-in tools", { ...context, builtins: context.builtins.slice(1) }],
  ["connection name", { ...context, connections: [{ ...mail, name: "post" }, chat] }],
  ["destination", { ...context, connections: [{ ...mail, destination: "https://other.example.test" }, chat] }],
  ["contracts of a connection", { ...context, connections: [{ ...mail, contracts: "2" }, chat] }],
  ["test permissions", { ...context, test: { permissions: digest("3"), fixtures: digest("2") } }],
  ["fixtures", { ...context, test: { permissions: digest("1"), fixtures: digest("3") } }],
  ["absence of a test", untested],
])("another %s makes another context", (_name, other) => {
  expect(contextIdOf(other)).not.toBe(contextIdOf(context));
});

test("the order in which connections and tools are read makes no other context", () => {
  const reordered = {
    ...context,
    builtins: context.builtins.toReversed(),
    connections: context.connections.toReversed(),
  };
  expect(contextIdOf(reordered)).toBe(contextIdOf(context));
});

test("the version of the checkers is part of a context, and the ID of a version stays what it was", () => {
  const first = "20c2d30598e85581cc5a47fc94d26b0b346a40bca4f726639f7428cd2aff4d4b";
  expect(contextIdOf(context, 1)).toBe(first);
  expect(contextIdOf(context, 2)).not.toBe(first);
});
