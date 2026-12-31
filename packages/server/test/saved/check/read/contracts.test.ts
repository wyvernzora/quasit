import { expect, it, vi } from "vitest";

import type { JsonObject } from "@quasit/core";

import type { CheckContext } from "../../../../src/saved/check/context.js";
import {
  type BuiltinAnswer,
  type ConnectionAnswer,
  type ContractSource,
  knownContracts,
} from "../../../../src/saved/check/read/contracts.js";
import { id } from "../../../support/saved/saving.js";
import { interfaceOf, objectOf } from "../../../support/saved/selections.js";
import { plainContext } from "../../../support/saved/stored-checks.js";

const mail = interfaceOf(objectOf({ to: "string" }), objectOf({ sent: "boolean" }));
const send = { tool: "send", ...mail };
const context: CheckContext = {
  ...plainContext,
  builtins: [
    { id: id("get"), name: "kv/get" },
    { id: id("set"), name: "kv/set" },
  ],
  connections: [
    { id: id("c1"), name: "mail", destination: "https://mail.example.test", contracts: "g1" },
    { id: id("c2"), name: "tickets", destination: "https://tickets.example.test", contracts: "g1" },
  ],
};
const here = { destination: "https://mail.example.test", contracts: "g1" };
const links = [
  { calls: [], builtins: [id("get")], tools: [{ id: id("c1"), tool: "send" }] },
  { calls: [], builtins: [], tools: [{ id: id("c1"), tool: "send" }] },
];
const limits = { contractBytes: 10_000, contractTimeoutMs: 10_000 };
const builtins: BuiltinAnswer = { generation: "b1", tools: [{ id: id("get"), ...mail }] };

function source(answer: ConnectionAnswer | (() => Promise<ConnectionAnswer>), given = builtins) {
  const asked = {
    builtins: vi.fn<ContractSource["builtins"]>(() => Promise.resolve(given)),
    connection: vi.fn<ContractSource["connection"]>(() =>
      typeof answer === "function" ? answer() : Promise.resolve(answer),
    ),
  };
  return { ...asked, known: (given_ = limits) => knownContracts(asked, context, links, given_) };
}

const nothing = { id: "c1", name: "mail", basis: null, tools: [] };
const unused = { id: "c2", name: "tickets", basis: null, tools: [] };

it("asks once, and only for what a task calls", async () => {
  const other = { ...send, tool: "drop" };
  const asked = source({ state: "listed", ...here, tools: [other, { ...send, token: "secret" } as never] });
  expect(await asked.known()).toEqual({
    builtins: [
      { id: "get", name: "kv/get", known: mail },
      { id: "set", name: "kv/set" },
    ],
    connections: [{ id: "c1", name: "mail", basis: "listed", tools: [send] }, unused],
  });
  expect(asked.builtins.mock.calls.map(([ids]) => ids)).toEqual([["get"]]);
  expect(asked.connection.mock.calls.map(([{ id: which, wanted }]) => [which, wanted])).toEqual([["c1", ["send"]]]);
});

it.each<[string, object]>([
  ["another destination", { destination: "https://other.example.test" }],
  ["another generation", { contracts: "g2" }],
])("an interface of %s is not of this check", async (_name, change) => {
  await expect(source({ state: "listed", ...here, tools: [send], ...change }).known()).rejects.toMatchObject({
    reason: "context_changed",
  });
  const { connections } = await source({ state: "seen", ...here, tools: [send], ...change }).known();
  expect(connections).toEqual([nothing, unused]);
});

it("what was seen at the same destination is told apart from what is listed", async () => {
  const { connections } = await source({ state: "seen", ...here, tools: [send] }).known();
  expect(connections[0]).toMatchObject({ basis: "same destination", tools: [send] });
});

it.each<[string, ConnectionAnswer | (() => Promise<ConnectionAnswer>)]>([
  ["says so", { state: "unknown" }],
  ["fails", () => Promise.reject(new Error("secret"))],
  [
    "fails before it promises anything",
    () => {
      throw new Error("secret");
    },
  ],
  ["never answers", () => new Promise(() => undefined)],
  ["lists a tool twice", { state: "listed", ...here, tools: [send, send] }],
])("nothing is known of a server that %s", async (_name, answer) => {
  const { connections } = await source(answer).known({ ...limits, contractTimeoutMs: 600 });
  expect(connections).toEqual([nothing, unused]);
});

it("built-in tools of another generation, or without one that is called, are not of this check", async () => {
  const listed = { state: "listed", ...here, tools: [send] } as const;
  for (const given of [
    { ...builtins, generation: "b2" },
    { ...builtins, tools: [] },
  ]) {
    await expect(source(listed, given).known()).rejects.toMatchObject({ reason: "context_changed" });
  }
});

it("a source of built-in tools that fails before it promises anything fails the check", async () => {
  const asked = source({ state: "unknown" });
  asked.builtins.mockImplementation(() => {
    throw new Error("secret");
  });
  await expect(asked.known()).rejects.toMatchObject({ reason: "failed" });
});

it("an interface that nests too deeply is not taken", async () => {
  const input = JSON.parse('{"not":'.repeat(1001) + "{}" + "}".repeat(1001)) as JsonObject;
  const listed = source({ state: "listed", ...here, tools: [{ ...send, input }] });
  await expect(listed.known()).rejects.toMatchObject({ reason: "selection_too_large" });
});

it("of built-in tools that no task calls, the names alone are handed on", async () => {
  const given = { ...context, builtins: context.builtins.map(one => ({ ...one, token: "secret", known: mail })) };
  const { builtins: known } = await knownContracts(source({ state: "unknown" }), given, [], limits);
  expect(known).toEqual([
    { id: "get", name: "kv/get" },
    { id: "set", name: "kv/set" },
  ]);
});

it("interfaces that are too large together are not taken in part", async () => {
  const bytes = Buffer.byteLength(JSON.stringify(send)) + Buffer.byteLength(JSON.stringify(mail));
  const listed = source({ state: "listed", ...here, tools: [send] });
  expect((await listed.known({ ...limits, contractBytes: bytes })).connections[0]?.basis).toBe("listed");
  await expect(listed.known({ ...limits, contractBytes: bytes - 1 })).rejects.toMatchObject({
    reason: "selection_too_large",
  });
});
