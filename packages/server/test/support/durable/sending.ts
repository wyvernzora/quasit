import type { Reservation } from "../../../dist/durable/changes/owner.js";
import { storedTool } from "../../../dist/durable/admission/terms.js";
import type { Checking } from "../../../dist/durable/discovery/sending/recheck.js";
import type { StopConditions } from "../../../dist/durable/discovery/sending/stop-check.js";
import { asAdmin } from "../store/admin.ts";

import { runsTime, timeLeft } from "./clock.ts";
import { taskOf, toolOf } from "./graph.ts";
import { changesOf, type OwnedRun } from "./local-changes.ts";
import { changeHost, type Send } from "./local-writes.ts";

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
  ...given,
});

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
