import { inspect } from "node:util";

import { expect, it } from "vitest";

import type { LinkedBinding } from "../../../src/saved/link/target.js";
import {
  caseDigest,
  decodeCase,
  decodeTask,
  encodeCase,
  encodeTask,
  taskDigest,
} from "../../../src/saved/save/authored.js";
import { encodeFields } from "../../../src/saved/save/fields.js";
import { membershipDigest } from "../../../src/saved/save/membership.js";
import { prepareSave } from "../../../src/saved/save/prepare.js";
import { plainContract } from "../../support/saved/contract.js";
import { accept, caseAt, id, observe, prepared, requestText, taskAt } from "../../support/saved/saving.js";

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
    inputText,
  });
  expect(diagnostics).toEqual([]);

  const caseOf = (text: string) => ({ op: "createCase", taskName: "one", name: "signed zero", inputText: text });
  const texts = [inputText, inputText.trim(), inputText.replace("-0", "0"), '{"2":1.0e0,"10":"later\\r\\n","zone":-0}'];
  const intents = texts.map(async text => accept(requestText({ edits: [edits[0], caseOf(text)] })));
  const bytes = (await Promise.all(intents)).map(({ receipt }) => Buffer.from(receipt.intent).toString("hex"));
  expect(new Set(bytes).size).toBe(texts.length);
  const digests = texts.map(text => caseDigest(encodeCase({ name: "one", taskId: id("a"), inputText: text })));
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

const texts = { source: "a", options: "{}", ...contract };

it.each(Object.keys(texts) as (keyof typeof texts)[])(
  "saves another spelling of `%s` as another version",
  async field => {
    const task = { id: "a", name: "one", source: texts.source, options: texts.options, contract };
    const observed = observe({ tasks: [task] });
    const text = texts[field];
    const edited = (written: string) =>
      prepared({ versions: [taskAt("a")], edits: [{ op: "editTask", taskId: id("a"), [field]: written }] }, observed);
    expect((await edited(text)).newTasks).toEqual([]);
    const digests = [observed.draft.tasks[0]?.digest];
    for (const written of [text + "\n", " " + text, text + "\r\n", text.replace("-0", "0") + "\t", ""]) {
      const [saved] = (await edited(written)).newTasks;
      // Only this text, and exactly as it was sent.
      expect(saved && decodeTask(saved.authored)).toEqual({
        ...{ name: "one", driver: "typescript", tools: [], ...texts },
        [field]: written,
      });
      digests.push(saved?.member.digest);
    }
    expect(new Set(digests).size).toBe(6);
  },
);

it("creates a task without a contract as one that is unfinished, and makes none up", async () => {
  const { newTasks } = await prepared({ edits: [{ op: "createTask", name: "one", source: "" }] }, observe({}));
  expect(newTasks.map(({ authored }) => decodeTask(authored))).toEqual([
    {
      ...{ name: "one", driver: "typescript", source: "", options: "{}", tools: [] },
      ...{ description: "", inputSchemaText: "", outputSchemaText: "", limitsText: "{}" },
    },
  ]);
});

it("takes a pin as a value, so that neither the order of names like 10 and 2 nor the spelling of a number counts", async () => {
  const digestOf = async (json: string) => {
    const tool = { alias: "call", select: "kv/get", with: "PIN" };
    const text = requestText({ edits: [{ op: "createTask", name: "one", source: "", tools: [tool] }] });
    const command = await accept(text.replace('"PIN"', json));
    const preparation = prepareSave(command, observe({}));
    return preparation.state === "prepared" ? preparation.newTasks[0]?.member.digest : undefined;
  };
  const digest = await digestOf('{"10":1,"2":-0}');
  expect(digest).toMatch(/^[0-9a-f]{64}$/);
  expect(await digestOf('{"2":-0.0,"10":1.0e0}')).toBe(digest);
  expect(await digestOf('{"10":1,"2":0}')).not.toBe(digest);
});

it("reads no bytes but its own, and says nothing of them", () => {
  const one = encodeCase({ name: "secret", taskId: id("a"), inputText: "" });
  for (const bytes of [one.subarray(0, -1), one.subarray(0, 12), new Uint8Array(0)]) {
    expect(() => decodeCase(bytes)).toThrow("A saved version cannot be read");
  }
  expect(() => decodeTask(one)).toThrow("A saved version cannot be read");
});

const tool = ["call", "kv/get", ["builtin", "k"], null, null, null];
const written = ["quasit saved task 2", "one", "typescript", "", "{}", ...Object.values(plainContract)];

it.each<[string, readonly string[]]>([
  ["another form", ["quasit saved task 1", ...written.slice(1)]],
  ["a field too few", written.slice(0, -1)],
  ["another driver", written.with(2, "shell")],
  ["a tool that is no JSON", [...written, "secret, not JSON"]],
  ["a tool with more than its fields", [...written, JSON.stringify([...tool, "secret"])]],
  ["a tool with fewer", [...written, JSON.stringify(tool.slice(0, -1))]],
  ["a task as target without its ID", [...written, JSON.stringify(tool.with(2, ["task"]))]],
  ["an unresolved target with an ID", [...written, JSON.stringify(tool.with(2, ["unresolved", "secret"]))]],
  ["a target of another kind", [...written, JSON.stringify(tool.with(2, ["secret", "k"]))]],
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

it("saves JSON that is broken, and tells the author which field to correct", async () => {
  const observed = observe({ tasks: [{ id: "a", name: "one" }], cases: [{ id: "c", taskId: "a", name: "x" }] });
  const edits = [
    { op: "editTask", taskId: id("a"), source: "export default (", options: '{"model":"secret",}' },
    { op: "editCase", caseId: "c", inputText: '{"a":1,"a":2}' },
    { op: "createCase", taskId: id("a"), name: "y", inputText: "[]" },
  ] as const;
  const { newTasks, newCases, diagnostics } = await prepared({ versions: [taskAt("a"), caseAt("c")], edits }, observed);
  expect(newTasks.map(({ authored }) => decodeTask(authored).options)).toEqual(['{"model":"secret",}']);
  expect(diagnostics).toEqual([
    {
      subject: { kind: "task", taskId: "a", field: "options" },
      code: "malformed",
      message: expect.any(String) as string,
    },
    { subject: { kind: "case", caseId: "c" }, code: "repeated_name", message: expect.any(String) as string },
    {
      subject: { kind: "case", caseId: newCases[1]?.member.id },
      code: "not_object",
      message: expect.any(String) as string,
    },
  ]);
  expect(JSON.stringify(diagnostics)).not.toContain("secret");
});

it("tells what is wrong with a text only where an edit wrote it", async () => {
  const broken = '{"a":1,}';
  const observed = observe({
    tasks: [
      { id: "a", name: "one", options: broken },
      { id: "b", name: "two" },
    ],
    cases: [{ id: "c", taskId: "a", name: "x", inputText: broken }],
  });
  const versions = [taskAt("a"), taskAt("b"), caseAt("c")];
  const around = [
    { op: "renameTask", taskId: id("a"), name: "uno" },
    { op: "editTask", taskId: id("a"), source: "edited", tools: [{ alias: "call", select: "two" }] },
    { op: "renameCase", caseId: "c", name: "y" },
    { op: "moveCase", caseId: "c", taskId: id("b") },
  ] as const;
  const left = await prepared({ versions, edits: around }, observed);
  expect([left.newTasks.length, left.newCases.length]).toEqual([1, 1]);
  expect(left.diagnostics).toEqual([]);

  const writes = [
    { op: "editTask", taskId: id("a"), options: broken },
    { op: "editCase", caseId: "c", inputText: broken },
  ] as const;
  const written = await prepared({ versions, edits: [...writes, ...around] }, observed);
  expect(written.diagnostics).toMatchObject([
    { subject: { kind: "task", taskId: "a", field: "options" }, code: "malformed" },
    { subject: { kind: "case", caseId: "c" }, code: "malformed" },
  ]);
});
