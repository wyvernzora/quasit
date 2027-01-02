import { expect, test } from "vitest";

import type { RunCall } from "@quasit/api/internal";

import { recordedFor, runSource } from "../../../src/task/test-panel/recorded.js";
import { entry, idOf, knownOf, rowsOf } from "../../support/task-code.js";
import { calledAs, toldRun } from "../../support/told-runs.js";

const call = (place: number, name: string, given: Partial<RunCall> = {}) =>
  calledAs("0/" + String(place), { name, startedAt: 100 + place, input: {}, output: { place }, ...given });
const tool = { driver: "mcp" };

/** What a test takes from a run that made these calls, of a task and the tasks with these names in the run. */
function sourceOf(children: readonly RunCall[], called: readonly string[] = []) {
  const tasks = ["triage", ...called].map(name => ({ taskId: "id of " + name, versionId: "v", name }));
  const selection = { state: "proven", snapshotId: "s1", rootTaskId: "id of triage", tasks } as const;
  const tree = { calls: [calledAs("0", { name: "triage", input: { ticket: 1 }, children: [...children] })] };
  return runSource(toldRun({}, { selection, tree }));
}

test("a run's answers go to the same targets by ID, also of a task renamed since, and what has none is left out", () => {
  const source = sourceOf(
    [call(1, "classify"), call(2, "crm/find_contact", tool), call(3, "old/find", tool), call(4, "gone")],
    ["classify"],
  );
  // Another task has the name by now.
  const draft = [
    entry("triage", "typescript", ["sort", "classify", "crm/find_contact"]),
    { ...entry("sort", "inference", []), taskId: "id of classify" },
    { ...entry("classify", "inference", []), taskId: "id of other" },
  ];
  const root = draft[0] ?? expect.fail();
  const tools = root.tools.map(each => {
    const id = { "id of sort": "id of classify", "id of classify": "id of other" }[each.target.id];
    return id ? { ...each, target: { kind: "task" as const, id } } : each;
  });
  const { answers, left } = recordedFor(rowsOf("triage", knownOf(draft), { ...root, tools }), source);
  expect([...answers].map(([id, recorded]) => [id, recorded.answers])).toEqual([
    [idOf("classify"), [{ output: { place: 1 } }]],
    [idOf("crm/find_contact"), [{ output: { place: 2 } }]],
  ]);
  expect(left).toEqual(["old/find", "gone"]);
});

test("one input recorded answers any, and several each their own with the first answer, as they started", () => {
  const source = sourceOf([
    call(4, "kv/get", { ...tool, input: { a: 1 } }),
    call(3, "kv/get", { ...tool, input: { a: 2 } }),
    call(2, "kv/get", { ...tool, input: { a: 1 } }),
    call(6, "kv/set", tool),
    call(5, "kv/set", tool),
  ]);
  expect(source?.input).toEqual({ ticket: 1 });
  expect(source?.recorded.map(({ name, answers }) => [name, answers])).toEqual([
    [
      "kv/get",
      [
        { input: { a: 1 }, output: { place: 2 } },
        { input: { a: 2 }, output: { place: 3 } },
      ],
    ],
    ["kv/set", [{ output: { place: 5 } }]],
  ]);
});

test("a call that failed or does not tell its content offers nothing, nor does a run without its input or tasks", () => {
  const untold = [call(1, "a", { status: "failed" }), call(2, "b", { input: undefined }), call(3, "c")];
  const [, , { output, ...withheld } = expect.fail()] = untold;
  expect(output).toBeDefined();
  expect(sourceOf([...untold.slice(0, 2), withheld])?.recorded).toEqual([]);
  expect(runSource(toldRun({}, { tree: { calls: [calledAs("0")] } }))).toBeUndefined();
  expect(runSource(toldRun({}, { tree: { calls: [call(1, "kv/get", { input: { key: "a" } })] } }))).toBeUndefined();
  expect(runSource(toldRun({}, { selection: { state: "unproven", reason: "damaged" } }))).toBeUndefined();
});

test("an answer is for its own input alone once a call with another one failed", () => {
  const answered = call(1, "crm/get", { ...tool, input: { id: 1 } });
  const failed = (id: number) => call(2, "crm/get", { ...tool, input: { id }, status: "failed" });
  const recordedWith = (other: RunCall) => sourceOf([answered, other])?.recorded[0];
  expect(recordedWith(failed(2))).toMatchObject({
    answers: [{ input: { id: 1 }, output: { place: 1 } }],
    unanswered: 1,
  });
  expect(recordedWith(failed(1))).toMatchObject({ answers: [{ output: { place: 1 } }], unanswered: 0 });
});

test("the answers of a name that two targets have now are left out", () => {
  const root = entry("triage", "typescript", ["crm/find_contact", "crm/find_contact"]);
  const [first = expect.fail(), second = expect.fail()] = root.tools;
  const other = { ...first, target: { ...first.target, id: "other" } };
  const known = knownOf([root]);
  const connections = ["crm-id", "other"].map(connectionId => ({ connectionId, name: "crm" })) as never;
  const linked = { ...known.linked, connections };
  const rows = rowsOf("triage", { ...known, linked }, { ...root, tools: [other, second] });
  const { answers, left } = recordedFor(rows, sourceOf([call(1, "crm/find_contact", tool)]));
  expect([rows.length, answers.size, left]).toEqual([2, 0, ["crm/find_contact"]]);
});
