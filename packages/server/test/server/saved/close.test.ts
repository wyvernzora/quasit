import { setImmediate as turn } from "node:timers/promises";

import { expect, it } from "vitest";

import { closeOf, type Opened } from "../../../dist/server/saved/close.js";

const byItself = ["checks", "upkeep", "preparer", "collecting", "telling", "schedules", "expiring"] as const;
const afterwards = ["runs", "inference", "live", "sealed", "sessions", "stores"] as const;

it("closes what begins anything by itself before the runs, and what others use after them", async () => {
  const closed: string[] = [];
  const parts = [...afterwards, ...byItself].map(name => {
    const close = async () => {
      // So that whoever does not wait for it is seen to.
      await turn();
      closed.push(name);
      return { status: "stopped" };
    };
    return [name, { close, stop: close }];
  });
  const { close } = closeOf(Object.fromEntries(parts) as Partial<Opened>, new AbortController(), 1_000);
  expect(await close()).toEqual({ status: "stopped" });
  expect(closed.slice(0, byItself.length).toSorted()).toEqual(byItself.toSorted());
  expect(closed.slice(byItself.length)).toEqual(afterwards);
});
