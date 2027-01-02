import { afterEach, expect, test, vi } from "vitest";

import { savedApi, workspaceOf } from "../../support/saved-api.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("a task is created in the set of the typed name, which is created with it where there is none", async () => {
  savedApi({ "/v2/workspace": () => Response.json(workspaceOf()) });
  const { refreshWorkspace } = await import("../../../src/saved/workspace.js");
  const { newTask } = await import("../../../src/tasks/create/new.js");
  await refreshWorkspace();
  const created = (task: string) => newTask("t1", task, "typescript");
  expect(created("Ops/greet")).toMatchObject([{ op: "createTask", taskId: "t1", name: "greet", setId: "ops" }]);
  expect(created("greet")[0]).not.toHaveProperty("setId");
  const [set, task] = created("letters/greet");
  expect(set).toMatchObject({ op: "createSet", name: "letters" });
  expect(task).toMatchObject({ setId: set?.op === "createSet" && set.setId });
});
