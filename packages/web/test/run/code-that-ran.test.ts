import { afterEach, expect, test, vi } from "vitest";

import { CodeThatRan } from "../../src/run/code-that-ran.js";
import { sourceOf } from "../../src/run/sources.js";
import { callsOf } from "../../src/trace/saved-calls.js";
import { markup } from "../support/markup.js";
import { calledAs } from "../support/told-runs.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("the code is of the task that was called, also where another task of the run has its name", async () => {
  vi.stubGlobal("fetch", (path: string) => Response.json({ driver: "typescript", source: "// at " + path }));
  const tasks = ["t1", "t2"].map(taskId => ({ taskId, versionId: taskId, name: "ops/get" }));
  const sources = tasks.map(({ taskId }) => sourceOf("r1", taskId));
  sources.forEach(source => source.subscribe(() => undefined));
  await vi.waitFor(() => {
    expect(sources.every(source => source.snapshot().value)).toBe(true);
  });
  const calls = callsOf({ calls: [calledAs("0", { name: "ops/get", target: { kind: "task", id: "t2" } })] });
  const selection = { state: "proven", snapshotId: "s1", rootTaskId: "t1", tasks } as const;
  const shown = markup(CodeThatRan, { runId: "r1", selection, call: calls[0] ?? expect.fail() });
  expect(shown).toContain("/source/t2");
});
