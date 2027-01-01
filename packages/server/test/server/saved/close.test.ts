import { setImmediate as turn } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import { closeOf, type Opened } from "../../../dist/server/saved/close.js";

const atOnce = [
  "runs",
  "checks",
  "upkeep",
  "preparer",
  "collecting",
  "telling",
  "schedules",
  "expiring",
  "polls",
] as const;
const afterwards = ["inference", "live", "sealed", "sessions", "stores"] as const;

it("closes the runs with what begins anything by itself, and what others use after them", async () => {
  const closed: string[] = [];
  const parts = [...afterwards, ...atOnce].map(name => {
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
  expect(closed.slice(0, atOnce.length).toSorted()).toEqual(atOnce.toSorted());
  expect(closed.slice(atOnce.length)).toEqual(afterwards);
});

it("ends what it asks of others and tells the runs of each close, whatever has not stopped by then", async () => {
  const ending = new AbortController();
  const told: unknown[] = [];
  const close = (graceMs: number) => {
    told.push({ graceMs, hasEnded: ending.signal.aborted });
    return Promise.resolve({ status: "stopped" } as const);
  };
  const checks = Promise.withResolvers<undefined>();
  const opened = { runs: { close }, checks: { close: () => checks.promise } };
  const closer = closeOf(opened, ending, 50);
  const closed = closer.close();
  void closer.close();
  expect(told).toEqual([50, 0].map(graceMs => ({ graceMs, hasEnded: true })));
  checks.resolve(undefined);
  expect(await closed).toEqual({ status: "stopped" });
});

it.each([
  { left: "a run did not stop", given: { runs: { close: () => Promise.resolve({ status: "abandoned", count: 1 }) } } },
  { left: "a part did not close", given: { inference: { close: () => Promise.reject(new Error("Still open")) } } },
])("keeps the lock for the end of the process if $left", async ({ given }) => {
  const stores = { close: vi.fn<() => Promise<void>>(() => Promise.resolve()) };
  await closeOf({ stores, ...given } as Partial<Opened>, new AbortController(), 0)
    .close()
    .catch(() => undefined);
  expect(stores.close).not.toHaveBeenCalled();
});
