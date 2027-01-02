import { afterEach, expect, test, vi } from "vitest";

import { placeEdits, placeText } from "../../../src/tasks/rename/save.js";
import { refusal, savedApi, workspaceOf } from "../../support/saved-api.js";
import { draftServer, savedTask } from "../../support/saved-draft.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const route = savedTask({ name: "ops/route", setId: "ops-id" });

const renamed = { op: "renameTask" as const, taskId: "t1", name: "triage" };
const moved = { op: "moveTask" as const, taskId: "t1", setId: "mail-id" };
const newId = expect.any(String) as string;

test.each([
  ["neither", { name: "route", set: { setId: "ops-id" } }, []],
  ["the name alone", { name: "triage", set: { setId: "ops-id" } }, [renamed]],
  ["the set alone", { name: "route", set: { setId: "mail-id" } }, [moved]],
  ["both", { name: "triage", set: { setId: null } }, [renamed, { ...moved, setId: null }]],
  [
    "the set for a new one",
    { name: "route", set: { newName: "letters" } },
    [
      { op: "createSet", setId: newId, name: "letters" },
      { ...moved, setId: newId },
    ],
  ],
])("a save of a task's name and set sends what changed: %s", (_, place, edits) => {
  const sent = placeEdits(route, place);
  expect(sent).toEqual(edits);
  expect(new Set(sent.flatMap(edit => ("setId" in edit ? [edit.setId] : []))).size).toBeLessThan(2);
});

test("a save of a task's name and set tells only what it sent", () => {
  const place = { name: "triage", set: { newName: "letters" } };
  expect([[renamed], [moved], [renamed, moved]].map(edits => placeText(edits, place))).toEqual([
    "The task is called triage now.",
    "The task is in the set letters now.",
    "The task is called triage and is in the set letters now.",
  ]);
});

test("all is sent that a dialog holds after a save that may have been carried out, one refused since or not", async () => {
  vi.useFakeTimers();
  const server = draftServer(route);
  const save = await import("../../../src/tasks/rename/save.js");
  const { commandOf } = await import("../../../src/saved/command.js");
  const action = save.labelAction("t1");
  server.answers.push(...Array.from({ length: 4 }, () => () => refusal(503)), () => refusal(409));
  const lost = save.saveLabels(action, [renamed]);
  await vi.advanceTimersByTimeAsync(10_000);
  commandOf(action).giveUp();
  await lost;
  await expect(save.saveLabels(action, [renamed])).resolves.toHaveProperty("refusal");
  const back = { name: "route", set: { setId: "ops-id" } };
  expect(save.placeEdits(route, back)).toEqual([
    { ...renamed, name: "route" },
    { ...moved, setId: "ops-id" },
  ]);
});

test("a task cannot have the name of another one of the chosen set, in capitals too, but its own", async () => {
  const sets = ["ops", "mail"].map(name => ({ setId: name + "-id", name }));
  savedApi({ "/v2/workspace": () => Response.json(workspaceOf({}, { sets })) });
  await (await import("../../../src/saved/workspace.js")).refreshWorkspace();
  const { placeErrorsOf } = await import("../../../src/tasks/rename/save.js");
  const sorting = savedTask({ taskId: "t2", name: "ops/sort", setId: "ops-id" });
  const tasks = new Map([route, sorting].map(task => [task.taskId, task]));
  const nameError = (name: string, setId: string) => placeErrorsOf("t1", { name, set: { setId } }, tasks).name;
  expect(nameError("Sort", "ops-id")).toBe("A task named Sort already exists.");
  expect([nameError("sort", "mail-id"), nameError("Route", "ops-id")]).toEqual([undefined, undefined]);
});
