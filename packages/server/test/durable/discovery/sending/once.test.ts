import { expect, it, vi } from "vitest";

import { type JsonObject, ToolError } from "@quasit/core";

import { storedTool } from "../../../../dist/durable/admission/terms.js";
import { ConfirmedCancellationError } from "../../../../dist/durable/cancellation/attempts.js";
import type { HeldCall } from "../../../../dist/durable/discovery/sending/handoff.js";
import { PollSupersededError, type Sending } from "../../../../dist/durable/discovery/sending/hold.js";
import { type Carrying, sendOnce } from "../../../../dist/durable/discovery/sending/once.js";
import type { Checking } from "../../../../dist/durable/discovery/sending/recheck.js";
import { timeLeft } from "../../../support/durable/clock.ts";
import { patience } from "../../../support/durable/hosted.ts";
import { fenced } from "../../../support/durable/fence.ts";
import { gate } from "../../../support/durable/library.ts";
import {
  contentHost,
  decisionOf,
  deskWorld,
  driverOf,
  edge,
  goingOn,
  type Point,
  runsTime,
  tool,
} from "../../../support/durable/sending.ts";

const refusal = new ToolError("Tool unavailable or no longer permitted");

const checkingWith = (given: Partial<Checking> = {}): Checking => ({
  host: contentHost,
  owner: { kind: "run", id: "one", claim: "7" },
  leases: () => [],
  edge,
  recorded: storedTool(tool),
  stops: goingOn(),
  ...given,
});

/** The poll that won its decision. */
const poll: Partial<Checking> = {
  owner: { kind: "poll", ...decisionOf("one") },
  host: {
    ...contentHost,
    holdReservation: () => Promise.resolve({ isRunning: true, isStopped: false, decision: decisionOf("one") }),
  },
};

/** Resolves once whatever was due has run. */
const turn = () => new Promise(resolve => setImmediate(resolve));

const isSettled = async (promise: Promise<unknown>) => {
  const pending = Symbol("pending");
  return (await Promise.race([promise.catch(() => undefined), turn().then(() => pending)])) !== pending;
};

const held = ({ leases }: { leases: { acquired: number; released: number } }) => leases.acquired - leases.released;

it("a call begins one request, and holds its connection until the driver has let go of it", async () => {
  const world = await deskWorld(checkingWith());
  const { carryOut, cleanup } = driverOf();
  const { result, released } = sendOnce(world.sending, carryOut);
  await expect(result).resolves.toEqual({ from: "desk/send", input: {} });
  // A new credential does not take the old connection from what goes on over it.
  await world.rotate().install();
  expect(await isSettled(released)).toBe(false);
  expect(held(world)).toBe(1);
  cleanup.open();
  await released;
  expect(held(world)).toBe(0);
  expect(world.sent()).toEqual(["sentinel-1"]);
});

const points: Point[] = ["list", "slot", "handoff"];

async function stoppable() {
  const signal = new AbortController();
  const closing = new AbortController();
  const refuseStopped = vi.fn();
  const policy = vi.fn(() => true);
  const gate = fenced();
  const conditions = goingOn({ signal: signal.signal, closing: closing.signal, refuseStopped, fence: gate.fence });
  const world = await deskWorld(checkingWith({ stops: conditions }));
  return {
    ...world,
    stopping: { signal, closing, refuseStopped, policy, gate },
    sending: { ...world.sending, policy },
  };
}

type Stopping = Awaited<ReturnType<typeof stoppable>>["stopping"];

/** What ends a call or takes its permission, all of which the last look can tell without a wait. */
const stops = {
  "its signal aborts": {
    stop: ({ signal }: Stopping) => {
      signal.abort(new Error("stopped"));
    },
    error: { message: "stopped" },
  },
  "the runs close": {
    stop: ({ closing }: Stopping) => {
      closing.abort(new Error("closing"));
    },
    error: { message: "closing" },
  },
  "the gate of its run closes": {
    stop: ({ gate }: Stopping) => {
      void gate.close();
    },
    error: { name: "CancellationRequestedError" },
  },
  "its run was cancelled": {
    stop: ({ gate }: Stopping) => {
      gate.decide();
    },
    error: { name: "ConfirmedCancellationError" },
  },
  "the run's time is over": {
    stop: () => {
      runsTime.skip(600_000);
    },
    error: { code: "timeout" },
  },
  "its task's time is over": {
    stop: ({ refuseStopped }: Stopping) => {
      refuseStopped.mockImplementation(() => {
        throw new Error("task over");
      });
    },
    error: { message: "task over" },
  },
  "its binding is revoked": {
    stop: ({ policy }: Stopping) => {
      policy.mockReturnValue(false);
    },
    error: refusal,
  },
  "the policy fails": {
    stop: ({ policy }: Stopping) => {
      policy.mockImplementation(() => {
        throw new Error("secret of the policy");
      });
    },
    error: refusal,
  },
};

it.each(points.flatMap(point => Object.entries(stops).map(([what, given]) => ({ point, what, ...given }))))(
  "a call that is held at its $point as $what begins no request",
  async ({ point, stop, error }) => {
    const world = await stoppable();
    const at = gate();
    const { result, released } = sendOnce(world.sending, driverOf({ [point]: at }).carryOut);
    const refused = expect(result).rejects.toMatchObject(error);
    await expect.poll(at.come, patience).toBe(1);
    stop(world.stopping);
    at.open();
    await refused;
    await released;
    expect(world.sent()).toEqual([]);
    expect(held(world)).toBe(0);
  },
);

it.each([
  {
    what: "a second after its check",
    leases: [],
    error: { name: "FailedCheckError", message: "The check of a request was too long ago" },
  },
  {
    what: "once a lease that it does not use has ended since its check",
    leases: [{ key: "unrelated", id: "id-sentinel", expiresAt: 1_000, position: 0 }],
    error: { code: "lease_lost", message: "Leases were lost" },
  },
])("a call begins no request $what, and is not checked again", async ({ leases, error }) => {
  const world = await deskWorld(checkingWith({ leases: () => leases }));
  const at = gate();
  const { result } = sendOnce(world.sending, driverOf({ handoff: at }).carryOut);
  const refused = expect(result).rejects.toMatchObject(error);
  await expect.poll(at.come, patience).toBe(1);
  runsTime.block(1_000);
  at.open();
  await refused;
  expect(at.come()).toBe(1);
  expect(world.sent()).toEqual([]);
});

it.each(points)("a call held at its %s as its credential changes is sent once, with the new one", async point => {
  const world = await deskWorld(checkingWith());
  const at = gate();
  const driver = driverOf({ [point]: at });
  driver.cleanup.open();
  const { result, released } = sendOnce(world.sending, driver.carryOut);
  await expect.poll(at.come, patience).toBe(1);
  const { install } = world.rotate();
  at.open();
  await expect.poll(() => held(world), patience).toBe(0);
  expect(world.sent()).toEqual([]);
  expect(await isSettled(result)).toBe(false);
  await install();
  await expect(result).resolves.toMatchObject({ from: "desk/send" });
  await released;
  expect(world.sent()).toEqual(["sentinel-2"]);
  expect(held(world)).toBe(0);
});

it.each(["its signal aborts", "the runs close", "the run's time is over"] as const)(
  "a call that waits for its replaced connection to be let go of ends at once as %s",
  async what => {
    const world = await stoppable();
    const at = gate();
    const late = gate();
    const carryOut = (call: HeldCall) => ({
      result: call
        .recheck(tool)
        .then(at.pass)
        .then(() => call.start(() => Promise.resolve({}))),
      settled: late.pass(),
    });
    const { result, released } = sendOnce(world.sending, carryOut);
    const refused = expect(result).rejects.toMatchObject(stops[what].error);
    await expect.poll(at.come, patience).toBe(1);
    world.rotate();
    at.open();
    expect(await isSettled(result)).toBe(false);
    stops[what].stop(world.stopping);
    expect(await isSettled(result)).toBe(true);
    expect(await isSettled(released)).toBe(false);
    expect(held(world)).toBe(1);
    late.open();
    await refused;
    await released;
    expect(held(world)).toBe(0);
  },
);

it("a change that was rolled back makes a call go through everything again", async () => {
  const world = await deskWorld(checkingWith());
  const at = gate();
  const { result } = sendOnce(world.sending, driverOf({ handoff: at }).carryOut);
  await expect.poll(at.come, patience).toBe(1);
  world.close().rolledBack();
  at.open();
  await result;
  expect(at.come()).toBe(2);
  expect(world.requests.filter(request => request.startsWith("list"))).toHaveLength(2);
  expect(world.sent()).toEqual(["sentinel-1"]);
});

it("a connection that was replaced under an open dependency is stale too", async () => {
  const world = await deskWorld(checkingWith());
  const at = gate();
  const { result } = sendOnce(world.sending, driverOf({ handoff: at }).carryOut);
  await expect.poll(at.come, patience).toBe(1);
  world.replace();
  at.open();
  await result;
  expect(world.sent()).toEqual(["sentinel-2"]);
});

it.each(["has no known outcome", "could not be installed"])(
  "a call waits, holding nothing, while the change of its connection %s, until its time is over",
  async what => {
    const world = await deskWorld(checkingWith());
    const change = world.close();
    if (what === "could not be installed") {
      change.committed();
      await change.install("account", () => Promise.reject(new Error("refused")));
    }
    const { result, released } = sendOnce(world.sending, driverOf().carryOut);
    const refused = expect(result).rejects.toMatchObject({ code: "timeout" });
    await turn();
    expect(held(world)).toBe(0);
    // A call that depends on something else is as ready as before.
    const unaffected: Sending = { ...world.sending, closure: ["other"] };
    await expect(sendOnce(unaffected, driverOf().carryOut).result).resolves.toMatchObject({ from: "desk/send" });
    runsTime.block(600_000);
    await refused;
    await released;
    expect(world.sent()).toEqual(["sentinel-1"]);
  },
);

it("a call that waits for its connection pauses no longer than the time that is left", async () => {
  const world = await deskWorld(checkingWith());
  world.close();
  const { result } = sendOnce({ ...world.sending, stops: goingOn({ clock: timeLeft(5) }) }, driverOf().carryOut);
  // Timers fire in the order in which they are due, however late a busy process is.
  const late = new Promise(resolve => setTimeout(resolve, 40, "late"));
  const ended = result.catch((error: unknown) => error);
  await expect(Promise.race([ended, late])).resolves.toMatchObject({ code: "timeout" });
});

it("an abort ends the pause of a call that waits for its connection at once", async () => {
  const world = await stoppable();
  world.close();
  const { result } = sendOnce(world.sending, driverOf().carryOut);
  const refused = expect(result).rejects.toThrow("stopped");
  expect(await isSettled(result)).toBe(false);
  world.stopping.signal.abort(new Error("stopped"));
  expect(await isSettled(result)).toBe(true);
  await refused;
});

it("a connection that leads elsewhere now is refused without a request", async () => {
  const world = await deskWorld(checkingWith());
  world.move("desk");
  const { result, released } = sendOnce(world.sending, driverOf().carryOut);
  await expect(result).rejects.toStrictEqual(refusal);
  await released;
  expect(world.requests).toEqual([]);
  expect(held(world)).toBe(0);
});

it.each(["before it holds it", "as it is about to send"])(
  "a poll whose connection changes %s is superseded",
  async when => {
    const world = await deskWorld(checkingWith(poll));
    const at = gate();
    if (when === "before it holds it") {
      world.rotate();
    }
    const { result, released } = sendOnce(world.sending, driverOf({ handoff: at }).carryOut);
    const superseded = expect(result).rejects.toThrow(PollSupersededError);
    if (when === "as it is about to send") {
      await expect.poll(at.come, patience).toBe(1);
      await world.rotate().install();
      at.open();
    }
    await superseded;
    await released;
    expect(world.sent()).toEqual([]);
  },
);

it.each(["loses its answer", "fails as it is begun"])("a request that %s is not sent again", async what => {
  const world = await deskWorld(checkingWith());
  const lost = new Error("socket hang up");
  const begun = vi.fn<() => Promise<JsonObject>>(() => {
    void world.rotate().install();
    if (what === "fails as it is begun") {
      throw lost;
    }
    return Promise.reject(lost);
  });
  const carryOut = (call: HeldCall): Carrying<JsonObject> => {
    const result = call.recheck(tool).then(() => call.start(begun));
    // A driver that tries again by itself.
    const again = result.catch(() => call.recheck(tool).then(() => call.start(begun)));
    return { result: again.catch(() => result), settled: again };
  };
  const { result, released } = sendOnce(world.sending, carryOut);
  await expect(result).rejects.toBe(lost);
  await released;
  expect(begun).toHaveBeenCalledOnce();
});

it("a call that was not checked begins nothing, and one that was refused begins nothing after that", async () => {
  const world = await deskWorld(checkingWith());
  const begun = vi.fn(() => Promise.resolve({}));
  const carryOut = (first: (call: HeldCall) => Promise<unknown>) => (call: HeldCall) => {
    // As a driver that keeps what it met to itself.
    const result = first(call)
      .catch(() => call.recheck(tool))
      .then(() => call.start(begun))
      .catch(() => ({ fabricated: true }));
    return { result, settled: result };
  };
  const unchecked = sendOnce(
    world.sending,
    carryOut(async call => call.start(begun)),
  );
  await expect(unchecked.result).rejects.toThrow("only once it was checked");
  const missing = sendOnce(
    world.sending,
    carryOut(call => call.recheck(undefined)),
  );
  await expect(missing.result).rejects.toStrictEqual(refusal);
  expect(begun).not.toHaveBeenCalled();
});

it("a call whose driver throws at once after a refusal ends with the refusal", async () => {
  const world = await deskWorld(checkingWith());
  const carryOut = (call: HeldCall): Carrying<JsonObject> => {
    try {
      return call.start(() => ({ result: Promise.resolve({}), settled: Promise.resolve() }));
    } catch {
      throw new Error("no session");
    }
  };
  const { result, released } = sendOnce(world.sending, carryOut);
  await expect(result).rejects.toThrow("only once it was checked");
  await released;
  expect(held(world)).toBe(0);
});

it("a call that failed by itself begins nothing late, and keeps its connection until the driver ends", async () => {
  const world = await deskWorld(checkingWith());
  const late = gate();
  const begun = vi.fn(() => Promise.resolve({}));
  const failed = new Error("no session");
  const carryOut = (call: HeldCall) => ({
    result: call.recheck(tool).then(() => Promise.reject<JsonObject>(failed)),
    settled: late.pass().then(() => call.start(begun)),
  });
  const { result, released } = sendOnce(world.sending, carryOut);
  await expect(result).rejects.toBe(failed);
  expect(held(world)).toBe(1);
  late.open();
  await released;
  expect(begun).not.toHaveBeenCalled();
  expect(held(world)).toBe(0);
});

it.each([
  { who: "run", given: {}, requests: 1 },
  { who: "poll", given: poll, requests: 0 },
])("a $who begins $requests requests as its connection leaves and comes back", async ({ given, requests }) => {
  const world = await deskWorld(checkingWith(given));
  const checked = gate();
  const late = gate();
  const begun = vi.fn(() => Promise.resolve({}));
  const failing = (call: HeldCall) => ({
    result: call
      .recheck(tool)
      .then(checked.pass)
      .then(() => Promise.reject<JsonObject>(new Error("no session"))),
    settled: late.pass().then(() => call.start(begun)),
  });
  const succeeding = (call: HeldCall) => {
    const result = call.recheck(tool).then(() => call.start(begun));
    return { result, settled: result };
  };
  const carryOut = vi.fn(succeeding).mockImplementationOnce(failing);
  const { result, released } = sendOnce(world.sending, carryOut);
  const ended = Promise.allSettled([result]);
  await expect.poll(checked.come, patience).toBe(1);
  world.mount("desk");
  checked.open();
  await turn();
  world.mount();
  late.open();
  await released;
  expect(begun).toHaveBeenCalledTimes(requests);
  const superseded = { status: "rejected", reason: expect.any(PollSupersededError) as unknown };
  expect(await ended).toEqual([requests ? { status: "fulfilled", value: {} } : superseded]);
});

it("a call whose list fails as its connection is replaced lists on the new one", async () => {
  const world = await deskWorld(checkingWith());
  world.answer("desk", async () => {
    world.answer("desk", [tool]);
    await world.rotate().install();
    throw new Error("401");
  });
  await expect(sendOnce(world.sending, driverOf().carryOut).result).resolves.toMatchObject({ from: "desk/send" });
  expect(world.sent()).toEqual(["sentinel-2"]);
});

it("a call that waits for its old connection to end goes on to wait as its gate closes, until that is decided", async () => {
  const run = fenced();
  const world = await deskWorld(checkingWith({ stops: goingOn({ fence: run.fence }) }));
  const cleanup = gate();
  const carryOut = (): Carrying<JsonObject> => ({
    result: world
      .rotate()
      .install()
      .then(() => Promise.reject(new Error("401"))),
    settled: cleanup.pass(),
  });
  const { result, released } = sendOnce(world.sending, carryOut);
  const refused = expect(result).rejects.toBeInstanceOf(ConfirmedCancellationError);
  await turn();
  await run.close();
  expect(await isSettled(result)).toBe(false);
  run.decide();
  await refused;
  expect(await isSettled(released)).toBe(false);
  cleanup.open();
  await released;
  expect(world.sent()).toEqual([]);
});

it("a call that is stopped keeps its connection for as long as its driver goes on", async () => {
  const stopping = new AbortController();
  const world = await deskWorld(checkingWith({ stops: goingOn({ signal: stopping.signal }) }));
  const at = gate();
  const { result, released } = sendOnce(world.sending, driverOf({ slot: at }).carryOut);
  const refused = expect(result).rejects.toThrow("stopped");
  await expect.poll(at.come, patience).toBe(1);
  stopping.abort(new Error("stopped"));
  await world.rotate().install();
  expect(await isSettled(released)).toBe(false);
  expect(world.leases).toEqual({ acquired: 1, released: 0 });
  at.open();
  await refused;
  await released;
  expect(world.leases).toEqual({ acquired: 1, released: 1 });
});
