import { expect, test } from "vitest";

import { route, runHash } from "../src/route.js";

test("a hash names the editor, or the runs with a run and one of its calls", () => {
  expect(route("#editor")).toEqual({ view: "editor" });
  expect(route("")).toEqual({ view: "runs" });
  expect(route("#runs")).toEqual({ view: "runs" });
  expect(route("#runs/r-1")).toEqual({ view: "runs", runId: "r-1", invocationId: undefined });
  expect(route("#runs/r-1/c-2")).toEqual({ view: "runs", runId: "r-1", invocationId: "c-2" });
  expect(route("#elsewhere/r-1")).toEqual({ view: "runs" });
  expect(route("#runs/%E0")).toEqual({ view: "runs" });
});

test("each ID is escaped on its own, so a slash in one cannot name another segment", () => {
  expect(runHash("r/1", "c 2")).toBe("#runs/r%2F1/c%202");
  expect(route(runHash("r/1", "c/2"))).toEqual({ view: "runs", runId: "r/1", invocationId: "c/2" });
  expect(route(runHash("r-1"))).toEqual({ view: "runs", runId: "r-1", invocationId: undefined });
});
