import { describe, expect, it } from "vitest";

import type { WorkspaceSnapshot } from "@quasit/catalog";

import { at, both, task } from "../support/both.js";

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
