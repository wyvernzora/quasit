import { Cron } from "croner";
import { expect, onTestFinished, vi } from "vitest";

import { openSchedules } from "../../../dist/saved/schedules/open.js";
import type { Scheduling } from "../../../src/saved/schedules/slot.js";
import type { Queryable } from "../../../src/store/queryable.js";
import type { LogEntry } from "../../../src/server/log-sink.js";

import type { StartingWorkspace } from "./starting.js";

/** In what only a look reads, and in what only a preparation does. */
export const ofLook = "AS asked";
export const ofPreparation = "quasit_secrets";

/** The start of the second that is this many seconds from now. */
export const secondsFromNow = (seconds: number) => Math.floor(Date.now() / 1000 + seconds) * 1000;

/** The expression of a schedule that names no time of its own in these tests. */
export const never = "0 0 1 1 *";

/** Have every schedule count as set long ago, or else as set only later. */
export const setLongAgo = ({ pool }: Pick<StartingWorkspace, "pool">, isLongAgo = true) =>
  pool.query("UPDATE quasit_workflow_guard SET effective_at = $1", [isLongAgo ? 0 : "infinity"]);

const once = (at: number) => new Cron(new Date(at).toISOString());

/** Hold what the first preparation reads until `letGo` is called. */
export function holdingPreparation({ requesting }: StartingWorkspace) {
  const { promise: isPreparing, resolve: begin } = Promise.withResolvers<undefined>();
  const { promise: isLetGo, resolve: letGo } = Promise.withResolvers<undefined>();
  const reads: Queryable = {
    query: async (text, values) => {
      if (text.includes(ofPreparation)) {
        begin(undefined);
        await isLetGo;
      }
      return requesting.reads.query(text, values);
    },
  };
  return { reads, isPreparing, letGo };
}

/** Carry out the schedules of an installation, each of which names these times unless it is `never`. */
export function schedulesOf({ requesting }: StartingWorkspace, at: number | Cron, given: Partial<Scheduling> = {}) {
  const log: LogEntry[] = [];
  let looks = 0;
  let decisions = 0;
  let underWay = 0;
  let lastAt = 0;
  const noted = async <T>(work: () => Promise<T>) => {
    underWay += 1;
    try {
      return await work();
    } finally {
      underWay -= 1;
      lastAt = performance.now();
    }
  };
  const { reads } = { ...requesting, ...given };
  const counted: Queryable = {
    query: (text, values) => {
      looks += Number(text.includes(ofLook));
      return noted(() => reads.query(text, values));
    },
  };
  const transact: Scheduling["transact"] = work => {
    decisions += 1;
    return noted(() => requesting.transact(work));
  };
  const told = { log: (entry: LogEntry) => log.push(entry) };
  const scheduling = { ...requesting, transact, ...given, reads: counted, ...told };
  const named = typeof at === "number" ? once(at) : at;
  const schedules = openSchedules(scheduling, ({ cron }) => (cron === never ? new Cron(never) : named));
  onTestFinished(() => schedules.close());
  return {
    ...schedules,
    log,
    /** How often a slot was to be decided. */
    decisions: () => decisions,
    /** Resolves once a whole look has begun and ended after this, and what came of it has too or waits. */
    looked: async () => {
      const before = looks;
      // One can be under way, and the one after the next begins only when the next has ended.
      await vi.waitFor(() => {
        schedules.look();
        expect(looks).toBeGreaterThan(before + 2);
      }, 10_000);
      await vi.waitFor(() => {
        expect(underWay === 0 && performance.now() - lastAt > 100).toBe(true);
      }, 10_000);
    },
  };
}

/** What is stored of the slots of schedules. */
export async function slotsOf({ pool }: Pick<StartingWorkspace, "pool">) {
  const { rows } = await pool.query(`SELECT workflow_id AS "automationId", last_slot::float8 AS at, disposition, reason
    FROM quasit_schedule_decision ORDER BY decided_at`);
  return rows as { automationId: string; at: number; disposition: string; reason: string | null }[];
}
