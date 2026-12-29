import { expect, test } from "vitest";

import type { Commit } from "@quasit/api";

import { answered, asking, comparedWith, historyStart, nextRead, selection } from "../../../src/task/history/pages.js";
import { committedText } from "../../../src/task/history/commit-time.js";

/** Full object names of one repeated character, as the address must give a commit. */
const [A, B, C, D] = ["a", "b", "c", "d"].map(name => name.repeat(40)) as [string, string, string, string];
const commit = (name: string): Commit => ({ commit: name, message: "Change " + name, committedAt: 1 });

const first = answered(asking(historyStart("t"), ""), "t", "", {
  page: { commits: [commit(C), commit(B)], cursor: B },
});

/** The first `count` pages of a long history, 50 commits each, with the cursor of the next. */
const pages = (count: number) =>
  Array.from({ length: count }, (_, page) => page).reduce(
    (state, page) =>
      answered(asking(state, state.cursor ?? ""), "t", state.cursor ?? "", {
        page: {
          commits: Array.from({ length: 50 }, (_, at) => commit((page * 50 + at).toString(16).padStart(40, "0"))),
          cursor: (page * 50 + 49).toString(16).padStart(40, "0"),
        },
      }),
    historyStart("t"),
  );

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

test("a commit's date is its day, with the time today and the year in another year, or a dash when git read none", () => {
  const at = new Date(2026, 11, 24, 7, 0, 0).getTime();
  expect(committedText(at, new Date(2026, 11, 27, 9, 0, 0).getTime())).toBe("24 Dec");
  expect(committedText(at, new Date(2026, 11, 24, 9, 0, 0).getTime())).toBe("Today 07:00");
  expect(committedText(at, new Date(2027, 0, 2, 9, 0, 0).getTime())).toBe("24 Dec 2026");
  expect(committedText(0, at)).toBe("—");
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

test("a commit segment that is no full object name selects the newest, and no page is read for it", () => {
  for (const wanted of ["a", A.toUpperCase(), A + "a", "zz".repeat(20)]) {
    expect([wanted, selection(first, wanted), nextRead(first, wanted)]).toEqual([wanted, 0, undefined]);
  }
});

test("a commit the first 200 commits do not hold selects the newest, and no further page is read for it", () => {
  const three = pages(3);
  expect([selection(three, D), nextRead(three, D)]).toEqual([undefined, three.cursor]);
  const four = pages(4);
  expect(four.commits).toHaveLength(200);
  expect([selection(four, D), nextRead(four, D)]).toEqual([0, undefined]);
});

test("an empty first page is read once, and selects nothing", () => {
  const empty = answered(asking(historyStart("t"), ""), "t", "", { page: { commits: [] } });
  expect([empty.read, nextRead(empty, undefined), selection(empty, undefined)]).toEqual([true, undefined, undefined]);
});

test("the last commit read waits for the next page, also beyond the first page", () => {
  const two = pages(2);
  expect(comparedWith(two, 98)).toBe(two.commits[99]?.commit);
  expect(comparedWith(two, 99)).toBeUndefined();
});
