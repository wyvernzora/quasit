import { Error as LibraryError } from "@dbos-inc/dbos-sdk";
import { expect, it } from "vitest";

import { ConfirmedCancellationError, type Fence, runAttempts } from "../../../dist/durable/cancellation/attempts.js";
import { CancellationRequestedError } from "../../../dist/durable/cancellation/requested.js";

/** What an attempt that is about to act is told. */
const told = ({ refuse }: Fence) => {
  try {
    refuse();
    return "go on";
  } catch (error) {
    return error;
  }
};

const requested = expect.any(CancellationRequestedError) as unknown;

it("a gate that closes refuses at once every attempt at its run, whenever it registered, and no other run", () => {
  const attempts = runAttempts();
  const old = attempts.register("one");
  const taking = attempts.register("one");
  const other = attempts.register("other");
  expect([old, taking].map(({ fence }) => told(fence))).toEqual(["go on", "go on"]);
  // Not awaited: whoever looks next finds it closed.
  void attempts.closeGate("one");
  const late = attempts.register("one");
  expect([old, taking, late].map(({ fence }) => told(fence))).toEqual([requested, requested, requested]);
  expect(told(other.fence)).toBe("go on");
  expect(late.fence.decided.aborted).toBe(false);
});

it("a gate that closed before any attempt registered stays closed after each has left", async () => {
  const attempts = runAttempts();
  await attempts.closeGate("one");
  attempts.register("one").leave();
  expect(told(attempts.register("one").fence)).toEqual(requested);
});

it("an attempt that leaves late, or twice, leaves the gate of the one that replaced it", async () => {
  const attempts = runAttempts();
  const old = attempts.register("one");
  const beside = attempts.register("one");
  old.leave();
  expect(attempts.isUnderWay("one")).toBe(true);
  beside.leave();
  expect(attempts.isUnderWay("one")).toBe(false);
  const replacing = attempts.register("one");
  old.leave();
  expect(attempts.isUnderWay("one")).toBe(true);
  await attempts.closeGate("one");
  expect(told(replacing.fence)).toEqual(requested);
});

it.each([
  { resolution: "confirmed" as const, reason: ConfirmedCancellationError },
  { resolution: "lost" as const, reason: LibraryError.DBOSWorkflowConflictError },
])(
  "a request that is $resolution stops all attempts for that reason, also one that comes later",
  ({ resolution, reason }) => {
    const attempts = runAttempts();
    const { fence } = attempts.register("one");
    fence.close();
    expect(fence.decided.aborted).toBe(false);
    attempts.decide({ runId: "one", resolution });
    // It can be told of one more than once.
    attempts.decide({ runId: "one", resolution });
    for (const each of [fence, attempts.register("one").fence]) {
      expect(each.decided.reason).toBeInstanceOf(reason);
      expect(told(each)).toBe(each.decided.reason);
    }
    expect(attempts.isUnderWay("one")).toBe(true);
  },
);
