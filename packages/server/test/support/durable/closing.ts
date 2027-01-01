import { setTimeout as sleep } from "node:timers/promises";

import { DBOS } from "@dbos-inc/dbos-sdk";
import { expect, onTestFinished, vi } from "vitest";

/** A grace that no test waits out. */
export const longGraceMs = 60_000;

/** A grace whose half cuts off what goes on, with time to end in the other half. */
export const shortGraceMs = 1_000;

/**
 * Begin a close, which has cut off what goes on once this resolves and then has a second left for that to end. The
 * timer is set after the one of the cutoff, for as long, and so fires after it.
 */
export async function cutOff(runs: { readonly close: (graceMs: number) => Promise<unknown> }) {
  const closed = runs.close(2_000);
  await sleep(1_000);
  return { closed };
}

/** Settles as the close does, and fails if that takes anything like the long grace. */
export async function promptly<T>(closed: Promise<T>) {
  const late = Symbol("late");
  const ended = await Promise.race([closed, sleep(20_000, late, { ref: false })]);
  expect(ended, "the close waits out its grace").not.toBe(late);
  return ended as T;
}

/** The rejections that nothing handles until the test has finished. */
export function unhandledRejections() {
  const unhandled: unknown[] = [];
  const note = (error: unknown) => unhandled.push(error);
  process.on("unhandledRejection", note);
  onTestFinished(() => {
    process.off("unhandledRejection", note);
  });
  return unhandled;
}

/** The shutdowns of the library, which follow at once when a close waits for nothing more. */
export function shutDowns() {
  const spy = vi.spyOn(DBOS, "shutdown");
  onTestFinished(() => {
    spy.mockRestore();
  });
  return spy;
}
