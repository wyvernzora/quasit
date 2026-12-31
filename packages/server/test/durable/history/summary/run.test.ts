import { expect, it } from "vitest";

import { classifiedRun } from "../../../../dist/durable/history/summary/run.js";

import { mark, metadata, noFacts } from "./runs.js";

it.each([
  ["ENQUEUED", "queued", "queued"],
  ["DELAYED", "queued", "queued"],
  ["PENDING", "running", "stopping"],
  ["SUCCESS", "succeeded", "succeeded"],
  ["ERROR", "failed", "interrupted"],
  ["MAX_RECOVERY_ATTEMPTS_EXCEEDED", "failed", "interrupted"],
  ["SUSPENDED", "blocked", "blocked"],
  ["constructor", "blocked", "blocked"],
])("classifies %s as %s, or as %s with a mark, beside the raw status", (rawStatus, unmarked, marked) => {
  const run = metadata("one", { status: rawStatus });
  const labels = { id: "one", rawStatus, task: "echo", createdAt: 10 };
  expect(classifiedRun(run, noFacts)).toEqual({ ...labels, status: unmarked });
  expect(classifiedRun({ ...run, interruption: mark }, noFacts)).toEqual({ ...labels, status: marked });
});

it("tells an operator's stop, a proven deadline and an unknown stop of cancelled runs apart", () => {
  // Alike in all but the ID, and past their deadline, from which nothing is concluded.
  const cancelled = { status: "CANCELLED", timeoutMs: 5, deadline: 15, completedAt: 20 };
  const facts = { ...noFacts, stops: new Map([["asked", "operator"] as const, ["late", "deadline"] as const]) };
  const stopped = ["asked", "late", "unknown"].map(id => {
    const { rawStatus, status, cause } = classifiedRun(metadata(id, cancelled), facts);
    return { rawStatus, status, cause };
  });
  expect(stopped).toEqual([
    { rawStatus: "CANCELLED", status: "cancelled", cause: undefined },
    { rawStatus: "CANCELLED", status: "failed", cause: "timeout" },
    { rawStatus: "CANCELLED", status: "failed", cause: "stopped_unknown" },
  ]);
});

it("shows a success as skipped with its reason, even an empty one, and no other run", () => {
  const facts = {
    ...noFacts,
    skips: new Map([
      ["a", "running"],
      ["b", ""],
      ["c", "running"],
    ]),
  };
  expect(classifiedRun(metadata("a"), facts)).toMatchObject({ status: "skipped", skipReason: "running" });
  expect(classifiedRun(metadata("b"), facts)).toMatchObject({ status: "skipped", skipReason: "" });
  const failed = classifiedRun(metadata("c", { status: "ERROR" }), facts);
  expect(failed.status).toBe("failed");
  expect(failed).not.toHaveProperty("skipReason");
});

it("keeps the end of an interrupted run, and shows none where only the last update is known", () => {
  const interrupted = { status: "ERROR", interruption: mark, updatedAt: 60 };
  const ended = classifiedRun(metadata("a", { ...interrupted, dequeuedAt: 12, completedAt: 50 }), noFacts);
  expect(ended).toMatchObject({ status: "interrupted", createdAt: 10, dequeuedAt: 12, completedAt: 50 });
  const endless = classifiedRun(metadata("b", interrupted), noFacts);
  expect(endless).toEqual({ id: "b", rawStatus: "ERROR", status: "interrupted", task: "echo", createdAt: 10 });
});

it("labels each run as it was admitted, whatever its workflow was called later", () => {
  const admitted = { task: "echo", workflowId: "w", origin: "trigger", test: true };
  const before = metadata("a", { attributes: { ...admitted, workflowName: "Old" } });
  const after = metadata("b", { attributes: { ...admitted, workflowName: "New", test: false } });
  const shown = [before, after].map(run => classifiedRun(run, noFacts));
  expect(shown).toMatchObject([
    { task: "echo", workflow: { id: "w", name: "Old" }, origin: "trigger", test: true },
    { task: "echo", workflow: { id: "w", name: "New" }, origin: "trigger" },
  ]);
  expect(shown[1]).not.toHaveProperty("test");
});
