import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { refusal } from "../support/saved-api.js";
import { draftServer, savedTask } from "../support/saved-draft.js";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", { visibilityState: "visible" });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a save waits for the one before it, but not once nobody knows what came of that", async () => {
  const server = draftServer(savedTask(), savedTask({ taskId: "t2" }));
  const { inTurn, saveToDraft } = await import("../../src/draft/save.js");
  const { commandOf } = await import("../../src/saved/command.js");
  const save = (taskId: string) =>
    inTurn("task/" + taskId, () =>
      saveToDraft("task/" + taskId, {
        edits: [{ op: "editTask", taskId, source: "B" }],
        ...{ versions: [{ taskId, versionId: taskId + "-1" }], reads: [], absentNames: [] },
      }),
    );
  const saved = () => server.saves.map(({ edits: [edit] }) => edit && "taskId" in edit && edit.taskId);
  const held = Promise.withResolvers<Response>();
  server.answers.push(() => held.promise, ...Array.from({ length: 3 }, () => () => refusal(503)));

  void save("t1");
  const second = save("t2");
  await vi.advanceTimersByTimeAsync(100);
  expect(saved()).toEqual(["t1"]);
  held.resolve(refusal(503));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(commandOf("task/t1").state()).toBe("unknown");
  expect(saved()).toEqual(["t1", "t1", "t1", "t1", "t2"]);
  await expect(second).resolves.toMatchObject({ state: "completed" });
});
