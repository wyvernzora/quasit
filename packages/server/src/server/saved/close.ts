import type { TaskDriver } from "@quasit/core";

import type { CloseResult } from "../../durable/closing.js";
import type { SealedReads } from "../../durable/history/read-pool.js";
import type { DurableRuns } from "../../durable/runs.js";
import type { openSavedChecks } from "../../saved/check/open.js";
import type { LiveInstallation } from "../../saved/install/live.js";
import type { TaskPreparer } from "../../saved/prepare/worker/preparer.js";
import type { PostgresStores } from "../../store/open/postgres.js";
import { stage } from "../stages.js";

import type { OpenedSessions } from "./database.js";
import type { keepUp } from "./upkeep.js";

/** What a server of saved tasks holds, in the order in which it is opened. */
export interface Opened {
  readonly stores: Pick<PostgresStores, "close">;
  readonly sessions: Pick<OpenedSessions, "close">;
  readonly sealed: Pick<SealedReads, "close">;
  readonly live: Pick<LiveInstallation, "close">;
  readonly inference: Pick<TaskDriver, "close">;
  readonly preparer: Pick<TaskPreparer, "close">;
  readonly checks: Pick<ReturnType<typeof openSavedChecks>, "close">;
  readonly runs: Pick<DurableRuns, "close">;
  readonly upkeep: ReturnType<typeof keepUp>;
}

/** No check begins any more, the one that runs ends with its process, and nothing of it is left to be stored. */
async function closeChecks({ checks, upkeep, preparer }: Partial<Opened>) {
  const ended = await Promise.allSettled([checks?.close(), upkeep?.close(), preparer?.close()]);
  const failed = ended.find(one => one.status === "rejected");
  if (failed) {
    throw failed.reason;
  }
}

/** The runs, which close the sandboxes and the connections to models with them, until `endsAt` at the latest. */
function runsClose(opened: Partial<Opened>) {
  let endsAt = Infinity;
  let isClosing = false;
  return {
    /** An earlier end counts, also once the runs are waited for. */
    endBy: (instant: number) => {
      endsAt = Math.min(endsAt, instant);
      if (isClosing) {
        void opened.runs?.close(Math.max(0, endsAt - performance.now())).catch(() => undefined);
      }
    },
    close: async (): Promise<CloseResult> => {
      isClosing = true;
      return (await opened.runs?.close(Math.max(0, endsAt - performance.now()))) ?? { status: "stopped" };
    },
  };
}

async function closeAll(opened: Partial<Opened>, closeRuns: () => Promise<CloseResult>) {
  const failures: unknown[] = [];
  const attempt = <T>(name: string, work: () => Promise<T> | undefined) =>
    stage(name, work).catch((error: unknown) => {
      failures.push(error);
      return undefined;
    });
  await attempt("The checks did not close", () => closeChecks(opened));
  const result = await attempt("The runs did not close", closeRuns);
  await attempt("The inference driver did not close", () => opened.inference?.close());
  await attempt("The connections did not close", () => opened.live?.close());
  await attempt("The reads of sealed records did not close", () => opened.sealed?.close());
  await attempt("The sessions did not close", () => opened.sessions?.close());
  await attempt("The database did not close", () => opened.stores?.close());
  if (!result || failures.length > 0) {
    throw failures[0];
  }
  return result;
}

/**
 * The close of what is there by then, once. It goes on past what fails and then rejects with the first failure. The
 * runs have `graceMs` from the first call of `close`. A second one, as `closeNow` at any time, leaves them no more.
 */
export function closeOf(opened: Partial<Opened>, ending: AbortController, graceMs: number) {
  const runs = runsClose(opened);
  let closing: Promise<CloseResult> | undefined;
  const closeWithin = (waitMs: number) => {
    // First, so that nothing which is closed waits for a tool server.
    ending.abort();
    runs.endBy(performance.now() + waitMs);
    return (closing ??= closeAll(opened, runs.close));
  };
  return { close: () => closeWithin(closing ? 0 : graceMs), closeNow: () => closeWithin(0) };
}
