import { expect, test } from "vitest";

import {
  answered,
  asking,
  committedText,
  comparedWith,
  type HistoryCommit,
  historyStart,
  nextRead,
  selection,
} from "../src/history.js";

const commit = (name: string): HistoryCommit => ({ commit: name, message: "Change " + name, committedAt: 1 });

const first = answered(asking(historyStart("t"), ""), "t", "", {
  page: { commits: [commit("c"), commit("b")], cursor: "b" },
});

test("the first page is read first, and each page read is added after those before it", () => {
  expect(nextRead(historyStart("t"), undefined)).toBe("");
  expect(first.commits.map(each => each.commit)).toEqual(["c", "b"]);
  const second = answered(asking(first, "b"), "t", "b", { page: { commits: [commit("a")] } });
  expect(second.commits.map(each => each.commit)).toEqual(["c", "b", "a"]);
  expect(second.cursor).toBeUndefined();
});

test("a late answer for another task, or for a page not being read, is dropped", () => {
  const reading = asking(first, "b");
  expect(answered(reading, "other", "b", { page: { commits: [commit("x")] } })).toBe(reading);
  expect(answered(reading, "t", "", { page: { commits: [commit("x")] } })).toBe(reading);
  expect(answered(first, "t", "b", { page: { commits: [commit("x")] } })).toBe(first);
});

test("a failed read keeps what was read and remembers the page to ask for again", () => {
  const failed = answered(asking(first, "b"), "t", "b", { error: "down" });
  expect(failed.failed).toEqual({ cursor: "b", error: "down" });
  expect(failed.commits).toHaveLength(2);
  expect(asking(failed, "b").failed).toBeUndefined();
});

test("the address selects its commit, else the newest, reading on while it may be on a later page", () => {
  expect(selection(first, undefined)).toBe(0);
  expect(selection(first, "b")).toBe(1);
  expect(selection(first, "a")).toBeUndefined();
  expect(nextRead(first, "a")).toBe("b");
  const all = answered(asking(first, "b"), "t", "b", { page: { commits: [commit("a")] } });
  expect(selection(all, "gone")).toBe(0);
  expect(nextRead(all, "gone")).toBeUndefined();
  expect(selection(historyStart("t"), undefined)).toBeUndefined();
});

test("a commit's date is its day, with the time today and the year in another year, or a dash when git read none", () => {
  const at = new Date(2026, 11, 24, 7, 0, 0).getTime();
  expect(committedText(at, new Date(2026, 11, 27, 9, 0, 0).getTime())).toBe("24 Dec");
  expect(committedText(at, new Date(2026, 11, 24, 9, 0, 0).getTime())).toBe("Today 07:00");
  expect(committedText(at, new Date(2027, 0, 2, 9, 0, 0).getTime())).toBe("24 Dec 2026");
  expect(committedText(0, at)).toBe("—");
});

test("a commit is compared with the next older one, the oldest of the whole history with nothing", () => {
  const all = answered(asking(first, "b"), "t", "b", { page: { commits: [commit("a")] } });
  expect(comparedWith(all, 0)).toBe("b");
  expect(comparedWith(all, 1)).toBe("a");
  expect(comparedWith(all, 2)).toBeNull();
});

test("the last commit of a page waits for the next page, which is read for it", () => {
  expect(comparedWith(first, 1)).toBeUndefined();
  expect(nextRead(first, "b")).toBe("b");
  expect(nextRead(first, "c")).toBeUndefined();
});
