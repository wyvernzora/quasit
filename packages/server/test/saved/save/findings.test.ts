import { expect, it } from "vitest";

import type { FixtureEdit } from "../../../src/saved/commands/request.js";
import type { Link } from "../../../src/saved/link/target.js";
import type { SavedDiagnostic } from "../../../src/saved/save/diagnostic.js";
import { encodeResult, saveResult } from "../../../src/saved/save/result.js";
import { plainContract } from "../../support/saved/contract.js";
import { caseAt, id, observe, prepared, taskAt } from "../../support/saved/saving.js";

const tasks = [
  { id: "a", name: "main" },
  { id: "b", name: "fetch" },
];
const drafted = observe({ tasks, cases: [{ id: "c", taskId: "a", name: "x" }] });
const broken = '{"secret":1,}';

const mock = (select: string, outputText = "{}") => ({ kind: "mock", select, outputText }) as const;
const answering = (...fixtures: readonly FixtureEdit[]) => ({ op: "editCase", caseId: "c", fixtures }) as const;

const codesOf = (diagnostics: readonly SavedDiagnostic[]) =>
  diagnostics.map(({ subject, code }) => [Object.values(subject).slice(2).join(" "), code]);

it.each([
  ["description", " \r\n", "blank"],
  ["inputSchemaText", "", "blank"],
  ["outputSchemaText", '{"type":"object","type":"object"}', "repeated_name"],
  ["outputSchemaText", '{"a":'.repeat(65) + "1" + "}".repeat(65), "too_deep"],
  ["inputSchemaText", '{"default":1e999}', "malformed"],
  ["inputSchemaText", `[${"0,".repeat(50_000)}0]`, "too_many_values"],
  ["limitsText", "[]", "not_object"],
  ["limitsText", "", "malformed"],
  ["options", broken, "malformed"],
])("saves a task whose %s is no use, and tells its author so (%#)", async (field, text, code) => {
  const edits = [{ op: "editTask", taskId: id("a"), [field]: text }] as never;
  const { newTasks, diagnostics, omittedDiagnostics } = await prepared({ versions: [taskAt("a")], edits }, drafted);
  expect(newTasks).toHaveLength(1);
  expect(diagnostics).toEqual([
    { subject: { kind: "task", taskId: "a", field }, code, message: expect.any(String) as string },
  ]);
  expect(omittedDiagnostics).toBe(0);
  expect(JSON.stringify(diagnostics)).not.toContain("secret");
});

it("tells of each field that a new task lacks, and nothing once they are given", async () => {
  const create = { op: "createTask", name: "new", source: "" } as const;
  const unfinished = await prepared({ edits: [create] }, drafted);
  expect(codesOf(unfinished.diagnostics)).toEqual([
    ["description", "blank"],
    ["inputSchemaText", "blank"],
    ["outputSchemaText", "blank"],
  ]);
  expect((await prepared({ edits: [{ ...create, ...plainContract }] }, drafted)).diagnostics).toEqual([]);
});

it("leaves to the preparation what only a parsed contract tells", async () => {
  const contract = { inputSchemaText: '{"type":"array"}', limitsText: '{"maxTokens":-1,"other":1}' };
  const edits = [{ op: "editTask", taskId: id("a"), ...contract }] as const;
  expect((await prepared({ versions: [taskAt("a")], edits }, drafted)).diagnostics).toEqual([]);
});

it("tells apart every text of a case and of its fixtures", async () => {
  const fixtures = [
    mock("fetch"),
    { kind: "recorded", select: "fetch", inputText: broken, outputText: "" },
    mock("nowhere", '"secret"'),
  ] as const;
  const edits = [{ ...answering(...fixtures), inputText: "[]", expectedOutputText: "" }] as const;
  const { diagnostics } = await prepared({ versions: [caseAt("c")], edits }, drafted);
  expect(codesOf(diagnostics)).toEqual([
    ["inputText", "not_object"],
    ["expectedOutputText", "malformed"],
    ["fixtures 1 inputText", "malformed"],
    ["fixtures 1 outputText", "malformed"],
    ["fixtures 2 target", "unresolved_target"],
    ["fixtures 2 outputText", "not_object"],
  ]);
  expect(JSON.stringify(diagnostics)).not.toMatch(/secret|nowhere|fetch/);
});

it("allows one answer to every call of a target, by whatever names it was chosen", async () => {
  const connections = [{ id: id("n"), name: "tickets" }];
  const link = (spelling: string, target: Link["target"]) => ({ spelling, target });
  const renamed = { kind: "mock", link: link("get", { kind: "task", id: id("b") }), outputText: "{}" } as const;
  const cases = [{ id: "c", taskId: "a", name: "x", fixtures: [renamed] }];
  const observed = observe({ tasks, cases, context: { connections } });
  const fixtures = [
    { kind: "mock", retain: 0, outputText: "{}" },
    { kind: "recorded", select: "fetch", inputText: "{}", outputText: "{}" },
    mock("tickets/list"),
    mock("fetch"),
    mock("tickets/get"),
    mock("tickets/list"),
  ] as const;
  const { diagnostics } = await prepared({ versions: [caseAt("c")], edits: [answering(...fixtures)] }, observed);
  expect(codesOf(diagnostics)).toEqual([
    ["fixtures 3 target", "repeated_mock"],
    ["fixtures 5 target", "repeated_mock"],
  ]);
});

it("says nothing of a field that no edit wrote", async () => {
  const fixtures = [
    { kind: "mock", link: { spelling: "gone", target: { kind: "unresolved" } }, outputText: "" },
  ] as const;
  const texts = { inputText: broken, expectedOutputText: broken, fixtures };
  const observed = observe({ tasks, cases: [{ id: "c", taskId: "a", name: "x", ...texts }] });
  const edits = [
    { op: "editCase", caseId: "c", expectedOutputText: null },
    { op: "renameCase", caseId: "c", name: "y" },
    { op: "moveCase", caseId: "c", taskId: id("b") },
  ] as const;
  const { newCases, diagnostics } = await prepared({ versions: [caseAt("c"), taskAt("b")], edits }, observed);
  expect(newCases).toHaveLength(1);
  expect(diagnostics).toEqual([]);
});

it("does not take a task and a case with one ID for each other", async () => {
  const cases = [{ id: "a", version: "a-case", taskId: "a", name: "x", inputText: broken }];
  const observed = observe({ tasks: [{ id: "a", name: "main", options: broken }], cases });
  const edits = [
    { op: "editTask", taskId: id("a"), source: "// new\n", options: "{}" },
    { op: "renameCase", caseId: "a", name: "y" },
  ] as const;
  const saved = await prepared({ versions: [taskAt("a"), caseAt("a", "a-case")], edits }, observed);
  expect([saved.newTasks.length, saved.newCases.length]).toEqual([1, 1]);
  expect(saved.diagnostics).toEqual([]);
});

it("tells twenty faults of a member at most and counts the others, so that a result fits its receipt", async () => {
  // Nearly as many fixtures as one request can have.
  const each = { kind: "mock", select: "f", outputText: "" } as const;
  const edits = Array.from({ length: 12 }, (_, index) => ({
    ...{ op: "createCase", taskId: id("a"), name: `case ${String(index)}` },
    ...{ inputText: "", fixtures: Array<typeof each>(900).fill(each) },
  }));
  const saved = await prepared({ reads: [taskAt("a")], edits: edits as never }, drafted);
  expect(saved.diagnostics).toHaveLength(12 * 20);
  expect(saved.omittedDiagnostics).toBe(12 * (1 + 900 * 2 - 20));
  expect(saved.diagnostics.slice(0, 3)).toMatchObject([
    { subject: { field: "inputText" } },
    { subject: { field: "fixtures", fixture: 0, part: "target" } },
    { subject: { field: "fixtures", fixture: 0, part: "outputText" } },
  ]);
  const nothing = { saved: [], replaced: [], removed: [] };
  const result = saveResult("d42", { tasks: nothing, cases: nothing }, saved);
  expect(result.omittedDiagnostics).toBe(saved.omittedDiagnostics);
  expect(encodeResult(result).byteLength).toBeLessThan(200_000);
});
