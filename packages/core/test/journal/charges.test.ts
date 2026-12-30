import { expect, it } from "vitest";

import { codes, type HostTool, type JsonObject, type TestPlan, ToolError } from "@quasit/core";

import { attempt, chargesOf, ending, hostTool } from "../support/journal.js";
import { world } from "../support/journal-world.js";
import { doubled } from "../support/nested.js";
import { type Handler, task } from "../support/test-run.js";

const mostBytes = Number.MAX_SAFE_INTEGER;
const strict = { type: "object", properties: { n: { type: "number" } }, additionalProperties: false };
const refusal = "Refused in a test run. Name it in live or give it an answer: t/a";
const fails = (error: Error) => () => Promise.reject(error);

interface Case {
  readonly name: string;
  readonly execute?: HostTool["execute"];
  readonly output?: JsonObject;
  readonly input?: JsonObject;
  readonly maxBytes?: number;
  readonly test?: TestPlan;
  readonly ends: { readonly status: string; readonly error?: string };
  readonly chargedBytes: number;
}

const failed = (error: string) => ({ status: "failed", error });
const cases: Case[] = [
  { name: "an output", output: { n: 1 }, ends: { status: "succeeded" }, chargedBytes: 7 },
  { name: "text that is not ASCII", execute: fails(new ToolError("ééé")), ends: failed(codes.tool), chargedBytes: 6 },
  { name: "no text", execute: fails(new ToolError("")), ends: failed(codes.tool), chargedBytes: 0 },
  {
    name: "a text that was cut",
    execute: fails(new ToolError("é".repeat(5000))),
    ends: failed(codes.tool),
    chargedBytes: 2048,
  },
  {
    name: "an error without a report",
    execute: fails(new Error("private")),
    ends: failed(codes.tool),
    chargedBytes: 0,
  },
  { name: "an output outside the contract", output: { other: 1 }, ends: failed(codes.invalid), chargedBytes: 11 },
  {
    name: "an output that is not JSON",
    output: { n: new Date(0) as never },
    ends: failed(codes.invalid),
    chargedBytes: 0,
  },
  { name: "arguments outside the contract", input: { other: 1 }, ends: failed(codes.invalid), chargedBytes: 0 },
  {
    name: "an output over the limit",
    output: { n: 100_000 },
    maxBytes: 15,
    ends: failed(codes.limit),
    chargedBytes: 12,
  },
  { name: "an output beyond any count", output: doubled(60), ends: failed(codes.limit), chargedBytes: mostBytes },
  { name: "a refusal of a test run", test: {}, ends: failed(codes.tool), chargedBytes: Buffer.byteLength(refusal) },
  {
    name: "an answer of a test run",
    test: { answers: { "t/a": [{ output: { n: 22 } }] } },
    ends: { status: "succeeded" },
    chargedBytes: 8,
  },
];

it.each(cases)("records what a call's answer was charged: $name", async one => {
  const { output = {}, execute = () => Promise.resolve(output), input = {}, maxBytes, test, ends, chargedBytes } = one;
  const root: Handler = async ({ call }) => {
    await call("a", input).catch(() => undefined);
    return {};
  };
  const tool = hostTool("t/a", execute);
  const made = {
    revisions: [task("root", [{ alias: "a", target: "t/a" }])],
    handlers: { root },
    tools: [{ ...tool, contract: { ...tool.contract, input: strict, output: strict } }],
    ...(maxBytes !== undefined && { limits: { maxBytes } }),
  };
  const { result, settled, journal } = attempt(made, [], test ? { test } : {});
  await ending(result);
  await settled;
  expect(chargesOf(journal.records)).toEqual([{ path: "0/0", ...ends, chargedBytes }]);
});

it("records no charge of a call that never began, nor of one that was refused", async () => {
  const root: Handler = ({ call }) => {
    void call("a", { when: new Date(0) as never });
    void call("b", {});
    return Promise.resolve({});
  };
  const { result, journal } = attempt(world({ root }));
  await result;
  expect(chargesOf(journal.records)).toEqual([
    { path: "0/0", status: "failed", error: codes.invalid, chargedBytes: 0 },
    { path: "0/1", status: "cancelled", error: codes.cancelled, chargedBytes: 0 },
  ]);
});

it("records no charge in a task's close", async () => {
  const { result, journal } = attempt(world({ root: ({ call }) => call("child", {}) }));
  await result;
  const closes = journal.records.filter(({ name }) => name.includes('"kind":"close"'));
  expect(closes.map(({ body }) => Object.keys(JSON.parse(body) as object))).toEqual([
    ["status", "output", "at"],
    ["status", "output", "at"],
  ]);
});
