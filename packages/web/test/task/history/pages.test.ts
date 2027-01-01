import { expect, test } from "vitest";

import type { Commit } from "@quasit/api";

import { answered, asking, comparedWith, historyStart, nextRead, selection } from "../../../src/task/history/pages.js";

/** Full object names of one repeated character, as the address must give a commit. */
const [A, B, C, D] = ["a", "b", "c", "d"].map(name => name.repeat(40)) as [string, string, string, string];
const commit = (name: string): Commit => ({ commit: name, message: "Change " + name, committedAt: 1 });

const first = answered(asking(historyStart("t"), ""), "t", "", {
  page: { commits: [commit(C), commit(B)], cursor: B },
});

test("the first page is read first, and each page read is added after those before it", () => {
  expect(nextRead(historyStart("t"), undefined)).toBe("");
  expect(first.commits.map(each => each.commit)).toEqual([C, B]);
  const second = answered(asking(first, B), "t", B, { page: { commits: [commit(A)] } });
  expect(second.commits.map(each => each.commit)).toEqual([C, B, A]);
  expect(second.cursor).toBeUndefined();
});

test("a late answer for another task, or for a page not being read, is dropped", () => {
  const reading = asking(first, B);
  expect(answered(reading, "other", B, { page: { commits: [commit("x")] } })).toBe(reading);
  expect(answered(reading, "t", "", { page: { commits: [commit("x")] } })).toBe(reading);
  expect(answered(first, "t", B, { page: { commits: [commit("x")] } })).toBe(first);
});

test("a failed read keeps what was read and remembers the page to ask for again", () => {
  const failed = answered(asking(first, B), "t", B, { error: "down" });
  expect(failed.failed).toEqual({ cursor: B, error: "down" });
  expect(failed.commits).toHaveLength(2);
  expect(failed.cursor).toBe(B);
  expect(asking(failed, B).failed).toBeUndefined();
});

test("the address selects its commit, else the newest, reading on while it may be on a later page", () => {
  expect(selection(first, undefined)).toBe(0);
  expect(selection(first, B)).toBe(1);
  expect(selection(first, A)).toBeUndefined();
  expect(nextRead(first, A)).toBe(B);
  const all = answered(asking(first, B), "t", B, { page: { commits: [commit(A)] } });
  expect(selection(all, D)).toBe(0);
  expect(nextRead(all, D)).toBeUndefined();
  expect(selection(historyStart("t"), undefined)).toBeUndefined();
});

test("a commit is compared with the next older one, the oldest of the whole history with nothing", () => {
  const all = answered(asking(first, B), "t", B, { page: { commits: [commit(A)] } });
  expect(comparedWith(all, 0)).toBe(B);
  expect(comparedWith(all, 1)).toBe(A);
  expect(comparedWith(all, 2)).toBeNull();
});

test("the last commit of a page waits for the next page, which is read for it", () => {
  expect(comparedWith(first, 1)).toBeUndefined();
  expect(nextRead(first, B)).toBe(B);
  expect(nextRead(first, C)).toBeUndefined();
});
