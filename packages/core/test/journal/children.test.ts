import { expect, it } from "vitest";

import { ReplayError } from "@quasit/core";

import { attempt, only, outline } from "../support/journal.js";
import { world } from "../support/journal-world.js";
import type { Handler } from "../support/test-run.js";

const root: Handler = async ({ call }) => ({ child: await call("child", {}), b: await call("b", {}) });

it("stops when a child whose close is saved now ends otherwise", async () => {
  const child: Handler = async ({ call }) => ({ of: await call("a", {}) });
  const first = attempt(world({ root, child }));
  await first.result;
  // Up to the child's close.
  const saved = only(first.journal.records, 0, 1, 2, 3, 4, 5, 6);
  expect(outline(saved).at(-1)).toBe("6 close 0/0 succeeded");
  const changed: Handler = async ({ call }) => ({ of: await call("a", {}), more: 1 });
  const again = world({ root, child: changed });
  const { result, settled } = attempt(again, saved);
  await expect(result).rejects.toThrow(ReplayError);
  await settled;
  expect(again.ran).toEqual([]);
  const failing = world({ root, child: () => Promise.reject(new Error("no")) });
  await expect(attempt(failing, only(saved, 0, 1, 2, 3)).result).rejects.toMatchObject({ code: "internal" });
});

it("closes the calls that never began as cancelled when their caller returns, in order and without an effect", async () => {
  const early: Handler = ({ call }) => {
    void call("child", {});
    void call("a", {});
    void call("other", {});
    return Promise.resolve({ early: true });
  };
  const made = world({ root: early });
  const { result, journal, opened } = attempt(made);
  await expect(result).resolves.toEqual({ early: true });
  expect(made.ran).toEqual([]);
  expect(opened).toEqual(["root"]);
  const whole = [
    "0 open 0",
    "1 enter 0",
    "2 open 0/0",
    "3 open 0/1",
    "4 result 0/1 cancelled",
    "5 open 0/2",
    "6 close 0/0 cancelled",
    "7 close 0/2 cancelled",
    "8 close 0 succeeded",
  ];
  expect(outline(journal.records)).toEqual(whole);
  for (let saved = 0; saved <= whole.length; saved++) {
    const again = world({ root: early });
    const repeated = attempt(again, journal.records.slice(0, saved));
    await expect(repeated.result).resolves.toEqual({ early: true });
    expect(outline(repeated.journal.records)).toEqual(whole);
    expect(again.ran).toEqual([]);
    expect(repeated.opened).toEqual(["root"]);
  }
});

it("makes a call whose open was never saved as new, also when it is another", async () => {
  const calling =
    (id: number): Handler =>
    async ({ call }) => ({ a: await call("a", {}), b: await call("b", { id }) });
  const first = attempt(world({ root: calling(1) }));
  await first.result;
  const again = world({ root: calling(2) });
  const { result, journal } = attempt(again, only(first.journal.records, 0, 1, 2, 3));
  await expect(result).resolves.toEqual({ a: { a: 1 }, b: { b: 1 } });
  expect(again.ran).toEqual(["b"]);
  expect(journal.issued[4]).toContain('"input":{"id":2}');
});

it("stops when a child's close is saved and one of the child's calls is not", async () => {
  const child: Handler = async ({ call }) => call("a", {});
  const first = attempt(world({ root, child }));
  await first.result;
  const saved = only(first.journal.records, 0, 1, 2, 3, 6);
  expect(outline(saved)).toEqual(["0 open 0", "1 enter 0", "2 open 0/0", "3 enter 0/0", "6 close 0/0 succeeded"]);
  const again = world({ root, child });
  const { result, settled, journal } = attempt(again, saved);
  await expect(result).rejects.toThrow(ReplayError);
  await settled;
  expect(again.ran).toEqual([]);
  expect(journal.records).toHaveLength(5);
});
