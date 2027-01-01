import { onTestFinished } from "vitest";

import type { JsonObject } from "@quasit/core";

import type { ChangeHost } from "../../../dist/durable/changes/make.js";
import type { Reservation } from "../../../dist/durable/changes/owner.js";
import { storedTool } from "../../../dist/durable/admission/terms.js";
import type { HeldCall } from "../../../dist/durable/discovery/sending/handoff.js";
import type { Sending } from "../../../dist/durable/discovery/sending/hold.js";
import type { Checking } from "../../../dist/durable/discovery/sending/recheck.js";
import type { Carrying } from "../../../dist/durable/discovery/sending/scope.js";
import type { StopConditions } from "../../../dist/durable/discovery/sending/stop-check.js";
import { resourceGates, type Target } from "../../../dist/saved/install/gates.js";
import { asAdmin } from "../store/admin.ts";

import { runsTime, timeLeft } from "./clock.ts";
import { fenced } from "./fence.ts";
import { taskOf, toolOf } from "./graph.ts";
import { gate } from "./library.ts";
import { changesOf, type OwnedRun } from "./local-changes.ts";
import { changeHost, type Send } from "./local-writes.ts";
import { scripted } from "./scripted.ts";

export { runsTime };

/** The tool that these calls are of. */
export const tool = toolOf("desk/send");

export const edge = { caller: taskOf("root"), binding: { alias: "send", target: "desk/send" } };

/** What stops nothing, unless it is given. */
export const goingOn = (given: Partial<StopConditions> = {}): StopConditions => ({
  signal: new AbortController().signal,
  closing: new AbortController().signal,
  clock: timeLeft(600_000),
  refuseStopped: () => undefined,
  fence: fenced().fence,
  ...given,
});

/** Hardly waits before a check is made again. */
export const soon: Checking["reading"] = { schedule: { soonMs: [], slowMs: 10 }, log: () => undefined };

/** What a call of the run is checked by, and the changes by which the run wins its leases. */
export function checkingOf(world: OwnedRun, given: Partial<Checking> = {}, send?: Send) {
  const changes = changesOf(world, world.owner);
  const checking: Checking = {
    host: changeHost(world.database, world.pool, send),
    owner: world.owner,
    leases: changes.held,
    edge,
    recorded: storedTool(tool),
    stops: goingOn(),
    reading: soon,
    ...given,
  };
  return { checking, changes };
}

/** What a poll of this ID was decided to do. */
export const decisionOf = (id: string): Reservation["decision"] => ({
  ...{ id, generation: "7", reservation: "reserved", origin: "timer", timer: "hourly" },
  ...{ action: "poll", binding: "bound", cursor: "at 3" },
});

/** What the library does as it hands the run to another execution, or takes it from every one. */
export const takeOver = (database: string, id: string) =>
  asAdmin("UPDATE dbos.workflow_status SET owner_xid = 'another' WHERE workflow_uuid = $1", database, [id]);

export const cancel = (database: string, id: string) =>
  asAdmin("UPDATE dbos.workflow_status SET owner_xid = NULL, status = 'CANCELLED' WHERE workflow_uuid = $1", database, [
    id,
  ]);

/** Have the lease end at the database's present time. */
export const expire = (database: string, key: string) =>
  asAdmin(
    `UPDATE quasit_lease_acquisitions SET expires_at = extract(epoch FROM clock_timestamp()) * 1000 WHERE key = $1`,
    database,
    [key],
  );

/** A database that finds nothing amiss, for tests of what is decided without one. Its clock stands at 0. */
export const contentHost: ChangeHost = {
  sessions: {
    connect: (() => {
      const nothing = () => undefined;
      const query = (text: string) =>
        Promise.resolve({
          command: text,
          rowCount: 1,
          rows: text.endsWith("SELECT now FROM clock") ? [{ now: 0 }] : [],
        });
      return Promise.resolve({ query, release: nothing, on: nothing, off: nothing });
    }) as never,
  },
  holdPermission: () => Promise.resolve(true),
};

/** A change of the one dependency that the connection `desk` has here. */
const account: ReadonlyMap<string, Target> = new Map([["account", "present"]]);

const installed = () => Promise.resolve({ release: () => undefined });

/** The connection `desk`, whose dependency is ready as one of another connection is, and what a call over it is sent with. */
export async function deskWorld(checking: Checking) {
  onTestFinished(runsTime.reset);
  // The calls of these tests ask by themselves, each at a point of their own.
  const world = scripted({ desk: [tool] }, { guard: null });
  const gates = resourceGates();
  let generation = 0;
  const close = () => {
    generation += 1;
    return gates.close(generation, account);
  };
  /** Commit a new credential, which is not installed yet. */
  const rotate = () => {
    const change = close();
    change.committed();
    world.rotate();
    return { install: () => change.install("account", installed), change };
  };
  const first = gates.close(0, new Map([...account, ["other", "present"]]));
  first.committed();
  await first.install("account", installed);
  await first.install("other", installed);
  const sending: Sending = {
    ...checking,
    gates,
    closure: ["account"],
    connections: world.connections,
    pin: { name: "desk", identity: world.connections.identity("desk") },
    policy: () => true,
  };
  /** The credential of each request of the tool that was begun, in order. */
  const sent = () => world.requests.flatMap(request => /^desk\/send \S+ (\S+)$/.exec(request)?.[1] ?? []);
  return { ...world, replace: world.rotate, gates, close, rotate, sending, sent };
}

/** Where a driver waits: before it lists, before it has a place to send from, and once the call was checked. */
export type Point = "list" | "slot" | "handoff";

/** Goes through all that a driver does for a call, and waits at the points that are held. */
export function driverOf(points: Partial<Record<Point, ReturnType<typeof gate>>> = {}) {
  /** The connection is used until this opens. */
  const cleanup = gate();
  const carryOut = (call: HeldCall): Carrying<JsonObject> => {
    const result = (async () => {
      await points.list?.pass();
      const [found] = await call.source.list(new AbortController().signal);
      await points.slot?.pass();
      await call.recheck(found);
      await points.handoff?.pass();
      return call.start(() => (found ?? tool).execute({}, new AbortController().signal));
    })();
    return { result, settled: result.then(cleanup.pass, () => undefined) };
  };
  return { carryOut, cleanup };
}
