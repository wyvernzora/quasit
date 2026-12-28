import { describe, expect, it } from "vitest";

import type { WorkspaceSnapshot } from "@quasit/catalog";

import { at, both, task } from "../support/both.js";
import { metadata } from "../support/workspace.js";

describe("a workflows/ directory, from a working tree and from a commit alike", () => {
  it("is not read, so neither a task nor a broken file there reaches the load", async () => {
    const { disk, commit, head } = await both(at("x", task), {
      ...at("workflows/flow", task),
      "workflows/broken/task.yaml": "driver: [",
    });
    expect(disk.error).toBeUndefined();
    expect([...(disk.tasks as WorkspaceSnapshot).tasks.keys()]).toEqual(["x"]);
    expect(commit).toEqual({ tasks: { ...(disk.tasks as object), commit: head } });
  });
});

describe("a manifest that declares triggers, from a working tree and from a commit alike", () => {
  it("fails the load as any unknown field does", async () => {
    const { disk, commit } = await both(at("x", { ...task, "task.yaml": metadata + "triggers: []\n" }));
    expect(disk).toEqual({ error: "QuasitError: tasks/x/task.yaml: Unknown field in manifest" });
    expect(commit).toEqual(disk);
  });
});
