import { expect, test } from "vitest";

import { statusLook } from "../../src/runs/status.js";

test("each status has its word and icon, an interrupted run drawn as a stopped one", () => {
  const look = (status: string) => [statusLook(status).word, statusLook(status).icon];
  expect(["succeeded", "failed", "running", "interrupted", "cancelled", "unfinished"].map(look)).toEqual([
    ["Succeeded", "ok"],
    ["Failed", "failed"],
    ["Running", "running"],
    ["Interrupted", "stopped"],
    ["Cancelled", "stopped"],
    ["Interrupted", "stopped"],
  ]);
  expect(statusLook("failed").chip).toBe("bg-bad-fill text-bad");
  expect(statusLook("paused")).toMatchObject({ word: "paused", icon: "info" });
});
