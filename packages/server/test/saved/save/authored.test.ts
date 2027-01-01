import { inspect } from "node:util";

import { expect, it } from "vitest";

import type { LinkedBinding } from "../../../src/saved/link/target.js";
import {
  caseDigest,
  decodeCase,
  decodeTask,
  encodeCase,
  encodeTask,
  type StoredCase,
  taskDigest,
} from "../../../src/saved/save/authored.js";
import { encodeFields } from "../../../src/saved/save/fields.js";
import { membershipDigest } from "../../../src/saved/save/membership.js";
import { plainContract } from "../../support/saved/contract.js";
import { accept, id, observe, plainCase, prepared, requestText } from "../../support/saved/saving.js";

const awkward = '﻿export default () => "$& $1 $$ é😀";\r\n\t\0 \n';
const inputText = String.raw` { "zone": -0, "10": "later\r\n", "2": 1.0e0 }` + "\r\n";
/** Each text as nothing but its own bytes would keep it. */
const contract = {
  description: " Says\r\n\u{FEFF}what\t",
  inputSchemaText: '{ "type":"object",\r\n"properties":{"10":{},"2":{"const":-0}} }\n',
  outputSchemaText: String.raw`{"type":"\u006fbject","minProperties":1.0e0}`,
  limitsText: '{"maxTokens" : 0}',
} as const;
const pins = { zone: -0, note: "a\r\n" };
const tools: LinkedBinding[] = [
  { alias: "b", link: { spelling: "kv/get", target: { kind: "builtin", id: id("k") } }, revision: "r", with: pins },
  { alias: "a", link: { spelling: "x/y/z", target: { kind: "connection", id: id("c"), tool: "y/z" } } },
  {
    alias: "c",
    link: { spelling: "gone", target: { kind: "unresolved" } },
    expected: { input: { required: ["b", "a"] }, output: {} },
  },
];

it("saves what was written byte for byte, and tells each change of it apart", async () => {
  const task = {
    name: "one",
    driver: "typescript" as const,
    source: awkward,
    options: ' {"b":1, "a":-0}\r\n',
    ...contract,
  };
  const edits = [
    { op: "createTask", ...task },
    { op: "createCase", taskName: "one", name: "signed zero", inputText },
  ] as const;
  const { newTasks, newCases, diagnostics } = await prepared({ edits }, observe({}));
  const [savedTask] = newTasks;
  const [savedCase] = newCases;
  expect(savedTask && decodeTask(savedTask.authored)).toStrictEqual({ ...task, tools: [] });
  expect(savedCase && decodeCase(savedCase.authored)).toStrictEqual({
    name: "signed zero",
    taskId: savedTask?.member.id,
    ...plainCase,
    inputText,
  });
  expect(diagnostics).toEqual([]);

  const caseOf = (text: string) => ({ op: "createCase", taskName: "one", name: "signed zero", inputText: text });
  const texts = [inputText, inputText.trim(), inputText.replace("-0", "0"), '{"2":1.0e0,"10":"later\\r\\n","zone":-0}'];
  const intents = texts.map(async text => accept(requestText({ edits: [edits[0], caseOf(text)] })));
  const bytes = (await Promise.all(intents)).map(({ receipt }) => Buffer.from(receipt.intent).toString("hex"));
  expect(new Set(bytes).size).toBe(texts.length);
  const digests = texts.map(text =>
    caseDigest(encodeCase({ ...plainCase, name: "one", taskId: id("a"), inputText: text })),
  );
  expect(new Set(digests).size).toBe(texts.length);
});

it("reads back every field of a task and of its tools, in their order", () => {
  const task = { name: "one", driver: "inference" as const, source: "", options: "not JSON", ...contract, tools };
  // Vitest's equality tells -0 from 0.
  expect(decodeTask(encodeTask(task))).toStrictEqual(task);
  expect(decodeTask(encodeTask(task)).tools.map(({ alias }) => alias)).toEqual(["b", "a", "c"]);
});

it("digests every decision about a task but its name, whose member has it", () => {
  const task = { name: "one", driver: "typescript" as const, source: "ab", options: "c", ...contract, tools };
  const [first, ...rest] = tools;
  const others = [
    { ...task, driver: "inference" as const },
    { ...task, source: "a", options: "bc" },
    { ...task, tools: rest },
    { ...task, tools: [{ ...first, with: { ...pins, zone: 0 } } as LinkedBinding, ...rest] },
    { ...task, tools: [{ ...first, revision: "s" } as LinkedBinding, ...rest] },
    { ...task, tools: tools.toReversed() },
  ];
  expect(new Set([task, ...others].map(taskDigest)).size).toBe(others.length + 1);
  expect(taskDigest({ ...task, name: "two" })).toBe(taskDigest(task));
});

it("creates a task without a contract as one that is unfinished, and makes none up", async () => {
  const { newTasks } = await prepared({ edits: [{ op: "createTask", name: "one", source: "" }] }, observe({}));
  expect(newTasks.map(({ authored }) => decodeTask(authored))).toEqual([
    {
      ...{ name: "one", driver: "typescript", source: "", options: "{}", tools: [] },
      ...{ description: "", inputSchemaText: "", outputSchemaText: "", limitsText: "{}" },
    },
  ]);
});

it("reads no bytes but its own, and says nothing of them", () => {
  const one = encodeCase({ ...plainCase, name: "secret", taskId: id("a"), inputText: "" });
  for (const bytes of [one.subarray(0, -1), one.subarray(0, 12), new Uint8Array(0)]) {
    expect(() => decodeCase(bytes)).toThrow("A saved version cannot be read");
  }
  expect(() => decodeTask(one)).toThrow("A saved version cannot be read");
});

const link = (target: LinkedBinding["link"]["target"], spelling = "x/y") => ({ spelling, target });
const answered: StoredCase = {
  name: "one",
  taskId: id("a"),
  inputText,
  expectedOutputText: ' {"10":-0,"2":1.0}\r\n',
  fixtures: [
    { kind: "recorded", link: link({ kind: "task", id: id("t") }), inputText: ' { "a":-0 }', outputText: "{}\r\n" },
    { kind: "recorded", link: link({ kind: "task", id: id("t") }), inputText: "", outputText: "not JSON" },
    { kind: "mock", link: link({ kind: "connection", id: id("k"), tool: "a/b" }), outputText: '{"\\u0061":1e0}' },
    { kind: "mock", link: link({ kind: "unresolved" }), outputText: "" },
  ],
};

it("reads back every field of a case and of its fixtures, in their order", () => {
  expect(decodeCase(encodeCase(answered))).toStrictEqual(answered);
  const plain = { name: "one", taskId: id("a"), ...plainCase };
  expect(decodeCase(encodeCase(plain))).toStrictEqual(plain);
});

it("digests every decision about a case", () => {
  const [first, second, third, last] = answered.fixtures;
  if (first?.kind !== "recorded" || !second || third?.kind !== "mock" || !last) {
    throw new Error("Expected four fixtures");
  }
  const having = (...fixtures: StoredCase["fixtures"]) => ({ ...answered, fixtures });
  const cases: StoredCase[] = [
    answered,
    { ...answered, name: "two" },
    { ...answered, taskId: id("b") },
    { ...answered, inputText: inputText.trim() },
    { ...answered, expectedOutputText: '{"10":-0,"2":1.0}' },
    { ...answered, expectedOutputText: "" },
    { ...answered, expectedOutputText: null },
    having(first, second, third),
    having(second, first, third, last),
    having({ ...first, inputText: '{ "a":0 }' }, second, third, last),
    having({ ...first, outputText: "{}" }, second, third, last),
    having({ kind: "mock", link: first.link, outputText: first.outputText }, second, third, last),
    having({ ...first, link: { ...first.link, spelling: "x/z" } }, second, third, last),
    having({ ...first, link: link({ kind: "task", id: id("u") }) }, second, third, last),
    having({ ...first, link: link({ kind: "builtin", id: id("t") }) }, second, third, last),
    having(first, second, { ...third, link: link({ kind: "connection", id: id("k"), tool: "a/c" }) }, last),
  ];
  expect(new Set(cases.map(one => caseDigest(encodeCase(one)))).size).toBe(cases.length);
});

const tool = ["call", "kv/get", ["builtin", "k"], null, null, null];
const written = ["quasit saved task 2", "one", "typescript", "", "{}", ...Object.values(plainContract)];

it.each<[string, readonly string[]]>([
  ["another form", ["quasit saved task 1", ...written.slice(1)]],
  ["a field too few", written.slice(0, -1)],
  ["a tool that is no JSON", [...written, "secret, not JSON"]],
])("reads no stored task with %s, and keeps nothing of its text in the error", (_case, fields) => {
  expect(decodeTask(encodeFields([...written, JSON.stringify(tool)])).tools).toHaveLength(1);
  let error: unknown;
  try {
    decodeTask(encodeFields(fields));
  } catch (thrown) {
    error = thrown;
  }
  expect(error).toMatchObject({ code: "internal", message: "A saved version cannot be read" });
  expect(inspect(error)).not.toContain("secret");
});

const recorded = ["recorded", '["x",["unresolved"]]', "{}", "{}"];
const storedCase = ["quasit saved case 2", "one", "a", "{}", "not compared", "", ...recorded];

it.each<[string, readonly string[]]>([
  ["another form", storedCase.with(0, "quasit saved case 1")],
  ["a fixture that is cut short", storedCase.slice(0, -1)],
  ["a link that is no JSON", storedCase.with(7, "secret")],
])("reads no stored case with %s, and keeps nothing of its text in the error", (_case, fields) => {
  expect(decodeCase(encodeFields(storedCase)).fixtures).toHaveLength(1);
  let error: unknown;
  try {
    decodeCase(encodeFields(fields));
  } catch (thrown) {
    error = thrown;
  }
  expect(error).toMatchObject({ code: "internal", message: "A saved version cannot be read" });
  expect(inspect(error)).not.toContain("secret");
});

it("digests a set by its members, in whatever order they come", () => {
  const cases = ["\u{10000}", "￿", "a"].map(name => ({ id: name, taskId: "a", name }));
  const { draft } = observe({
    tasks: [
      { id: "a", name: "one" },
      { id: "b", name: "two" },
    ],
    cases,
  });
  const turned = { tasks: draft.tasks.toReversed(), cases: draft.cases.toReversed() };
  expect(membershipDigest(turned)).toBe(membershipDigest(draft));
  const [first, ...rest] = draft.cases;
  const moved = first ? [{ ...first, taskId: id("b") }, ...rest] : [];
  expect(membershipDigest({ ...draft, cases: moved })).not.toBe(membershipDigest(draft));
});
