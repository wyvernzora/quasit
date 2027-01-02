import { expect, test } from "vitest";

import type { TaskChange } from "@quasit/api/internal";

import { historyRows } from "../../../src/task/history/rows.js";

const changeOf = (versionId: string | null, operation: TaskChange["operation"] = "publication"): TaskChange => ({
  ...{ activationId: "a", activationSeq: "1", activatedAt: 0, message: "", snapshotId: "s" },
  ...{ operation, versionId },
});
const told = (next: string | undefined, ...changes: TaskChange[]) =>
  historyRows({ changes, ...(next !== undefined && { next }) }).map(
    ({ word, isLive }) => word + (isLive ? ", live" : ""),
  );

test("tells a version that came, came back, went or was gone back to from one that was published over another", () => {
  const changes = [...[changeOf("3"), changeOf("1", "rollback"), changeOf("2"), changeOf(null), changeOf("1")]];
  expect(told(undefined, ...changes)).toEqual(["Published, live", "Went back", "New", "Removed", "New"]);
  expect(told(undefined, changeOf(null, "rollback"), changeOf("1"))).toEqual(["Removed", "New"]);
});

test("does not tell the oldest that was read as new while earlier ones follow", () => {
  expect(told("a", changeOf("2"))).toEqual(["Published, live"]);
});
