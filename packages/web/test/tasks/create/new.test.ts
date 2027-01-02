import { afterEach, expect, test, vi } from "vitest";

import type { SetChoice } from "../../../src/tasks/set-choice.js";
import { savedApi, workspaceOf } from "../../support/saved-api.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a task is created in the chosen set, or in that of the typed name, which is created where there is none", async () => {
  savedApi({ "/v2/workspace": () => Response.json(workspaceOf()) });
  const { refreshWorkspace } = await import("../../../src/saved/workspace.js");
  const { newTask } = await import("../../../src/tasks/create/new.js");
  const { choiceError } = await import("../../../src/tasks/set-choice.js");
  await refreshWorkspace();
  const created = (set: SetChoice) => newTask("t1", { name: "greet", set }, "typescript");
  for (const set of [{ setId: "ops" }, { newName: "Ops" }]) {
    expect(created(set)).toMatchObject([{ op: "createTask", taskId: "t1", name: "greet", setId: "ops" }]);
  }
  expect(created({ newName: "Default" })[0]).not.toHaveProperty("setId");
  const [set, task] = created({ newName: "letters" });
  expect(set).toMatchObject({ op: "createSet", name: "letters" });
  expect(task).toMatchObject({ setId: set?.op === "createSet" && set.setId });
  const errors = ["gone", "ops", null].map(setId => choiceError({ setId }));
  expect(errors).toEqual(["The set is not there any more.", undefined, undefined]);
});
