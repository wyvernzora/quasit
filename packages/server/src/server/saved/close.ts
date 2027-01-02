import type { CloseResult } from "../../durable/closing.js";
import type { DurableRuns } from "../../durable/runs.js";
import type { keepTelling } from "../../runs/notices/telling.js";
import type { Schedules } from "../../saved/schedules/open.js";
import { stage } from "../stages.js";

import type { keepPolling } from "./polling.js";
import type { keepProviding } from "./providers.js";
import type { keepUp } from "./upkeep.js";

interface Closable {
  readonly close: () => Promise<void>;
}

/** What a server of saved tasks holds, in the order in which it is opened. */
export interface Opened {
  stores: Closable;
  sessions: Closable;
  sealed: Closable;
  live: Closable;
  inference: Closable;
  providers: Awaited<ReturnType<typeof keepProviding>>;
  preparer: Closable;
  checks: Closable;
  runs: Pick<DurableRuns, "close">;
  upkeep: ReturnType<typeof keepUp>;
  collecting: Closable;
  telling: Pick<ReturnType<typeof keepTelling>, "look" | "ask" | "blockers" | "close">;
  expiring: Closable;
  schedules: Schedules;
  polls: ReturnType<typeof keepPolling>;
}

async function closeAll(opened: Partial<Opened>, runs: Promise<CloseResult>) {
  const failures: unknown[] = [];
  const attempt = <T>(name: string, work: () => Promise<T> | undefined) =>
    stage(name, work).catch((error: unknown) => {
      failures.push(error);
      return undefined;
    });
  const { stores, sessions, sealed, live, inference } = opened;
  const { providers, preparer, checks, upkeep, collecting, telling, expiring, schedules, polls } = opened;
  // The check that runs ends with its process, and each transaction that is under way is waited for. What ends among
  // the runs after this is told of by the next server, for which the database has it.
  const unattended = [providers, checks, preparer, upkeep, collecting, telling, expiring, schedules, polls].map(one =>
    attempt("What the server does by itself did not close", () => one?.close()),
  );
  const result = await attempt("The runs did not close", () => runs);
  await Promise.all(unattended);
  await attempt("The inference driver did not close", () => inference?.close());
  await attempt("The connections did not close", () => live?.close());
  await attempt("The reads of sealed records did not close", () => sealed?.close());
  await attempt("The sessions did not close", () => sessions?.close());
  // Otherwise the lock goes with the process, so that no other server has the database while some of this one goes on.
  if (result?.status === "stopped" && failures.length === 0) {
    await attempt("The database did not close", () => stores?.close());
  }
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
  let closing: Promise<CloseResult> | undefined;
  const closeWithin = (waitMs: number) => {
    // First, so that nothing which is closed waits for a tool server.
    ending.abort();
    // Told at once, since without the lock another server can have them. The earliest end of each call counts.
    const runs = opened.runs?.close(waitMs) ?? Promise.resolve({ status: "stopped" } as const);
    runs.catch(() => undefined);
    return (closing ??= closeAll(opened, runs));
  };
  return { close: () => closeWithin(closing ? 0 : graceMs), closeNow: () => closeWithin(0) };
}
