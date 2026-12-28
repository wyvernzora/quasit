import { expect, test } from "vitest";

import type { AttentionRow } from "../../src/notifications/rows.js";
import { chipText, emptyText, panelDrawn, readState, showChoices, shownRows } from "../../src/notifications/words.js";
import { notificationsHash } from "../../src/routes/queries.js";
import { route } from "../../src/routes/hashes.js";

const rows = (problem: boolean, count: number): AttentionRow[] =>
  Array.from({ length: count }, (_, index) => ({
    key: String(problem) + String(index),
    problem,
    kind: "",
    subject: "",
    detail: "",
    when: "",
  }));

test("the panel waits for every read it lists, and a failed one hides it only when no row is left", () => {
  expect(panelDrawn(["reading", "read"], 2)).toBe(false);
  expect(panelDrawn(["read", "read"], 0)).toBe(true);
  expect(panelDrawn(["failed", "read"], 2)).toBe(true);
  expect(panelDrawn(["failed", "read"], 0)).toBe(false);
  expect(panelDrawn(["failed"], 0)).toBe(false);
  expect(panelDrawn(["read"], 0)).toBe(true);
});

test("a read that failed counts as failed though an earlier one answered, so no row is not good news", () => {
  expect(readState(undefined, undefined)).toBe("reading");
  expect(readState([], undefined)).toBe("read");
  expect(readState(undefined, "offline")).toBe("failed");
  expect(readState([], "offline")).toBe("failed");
  expect(panelDrawn([readState([], "offline")], 0)).toBe(false);
});

test("the chip counts both kinds together, or names the one kind listed", () => {
  expect(chipText([...rows(false, 1), ...rows(true, 2)])).toBe("3 need attention");
  expect(chipText(rows(true, 1))).toBe("1 problem");
  expect(chipText(rows(true, 2))).toBe("2 problems");
  expect(chipText(rows(false, 1))).toBe("1 failed run");
  expect(chipText(rows(false, 4))).toBe("4 failed runs");
  expect(chipText([])).toBe("All clear");
});

test("the filter lets through the problems, the failed runs, or both with the runs first", () => {
  const runs = rows(false, 2);
  const problems = rows(true, 1);
  expect(shownRows("all", runs, problems)).toEqual([...runs, ...problems]);
  expect(shownRows("problems", runs, problems)).toEqual(problems);
  expect(shownRows("failed", runs, problems)).toEqual(runs);
  expect(showChoices).toEqual([
    ["all", "Everything"],
    ["problems", "Problems"],
    ["failed", "Failed runs"],
  ]);
});

test("each filter has its own sentence when nothing is listed", () => {
  expect(emptyText).toEqual({
    all: "No run has failed today, and every workflow can run.",
    problems: "No problems. Every connection, workflow and task can run.",
    failed: "No failed runs today.",
  });
});

test("the filter is in the address, so a link can open one", () => {
  expect(notificationsHash("all")).toBe("#notifications");
  expect(notificationsHash("problems")).toBe("#notifications?show=problems");
  expect(notificationsHash("failed")).toBe("#notifications?show=failed");
  expect(route("#notifications")).toEqual({ view: "notifications" });
  expect(route(notificationsHash("problems"))).toEqual({ view: "notifications", show: "problems" });
  expect(route(notificationsHash("failed"))).toEqual({ view: "notifications", show: "failed" });
  for (const show of ["all", "", "__proto__", "Problems"]) {
    expect(route("#notifications?show=" + show)).toEqual({ view: "notifications" });
  }
});
