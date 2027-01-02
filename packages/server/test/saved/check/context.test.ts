import { expect, test } from "vitest";

import { type CheckContext, contextIdOf } from "../../../src/saved/check/context.js";
import type { Digest } from "../../../src/saved/identity/ids.js";
import { id } from "../../support/saved/saving.js";

const digest = (digit: string) => digit.repeat(64) as Digest;

const mail = { id: id("c1"), destination: "https://mail.example.test", contracts: "1" };
const chat = { id: id("c2"), destination: "https://chat.example.test", contracts: "1" };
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
  ["permissions", { ...context, generations: { ...context.generations, permissions: "2" } }],
  ["destination", { ...context, connections: [{ ...mail, destination: "https://other.example.test" }, chat] }],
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
  const first = "2e75ea0ee17e6bd68c505d57dfb868639bdd58b6b7841d2a67cf5770ca90593a";
  expect(contextIdOf(context, 1)).toBe(first);
  expect(contextIdOf(context, 2)).not.toBe(first);
});
