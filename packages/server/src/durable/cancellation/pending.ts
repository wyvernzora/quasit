import { setTimeout as sleep } from "node:timers/promises";

import { type CancellationIntent, type PendingPage, readPendingCancellations } from "../../store/cancellation/store.js";
import type { Queryable } from "../../store/queryable.js";
import type { LogEntry } from "../../server/log-sink.js";

import { limited } from "./limit.js";
import { type DecidingHost, reconcileCancellation } from "./reconcile.js";
import { inTransaction } from "./transaction.js";

export interface Passing {
  readonly host: DecidingHost;
  readonly log: (entry: LogEntry) => void;
  /**
   * Told of each decision once it is committed, and so of when to abort what the run is still doing. It can be told of
   * one more than once, and is not told of one that was committed right before the process ended.
   */
  readonly onDecided: (intent: CancellationIntent) => void;
  /** How many requests are read at once. */
  readonly pageSize?: number;
  /** The pause after each pass. */
  readonly pauseMs?: number;
  /** How long one read, or the decision of one request, may take before the pass goes on without it. */
  readonly limitMs?: number;
}

const defaults = { pageSize: 100, pauseMs: 1_000, limitMs: 10_000 };

type Pass = Passing & typeof defaults & { readonly stopping: AbortSignal; readonly failed: Set<string> };

/**
 * Decide all pending requests, oldest first, again and again until the function returned is called, which resolves once
 * the pass waits for no read and no decision any more. A gate that was asked to close can still answer later, which
 * begins no decision. For the host that executes the runs, from before it lets any begin.
 *
 * Each pass starts from the first request, since one can be committed after a newer one was read. A request whose
 * decision fails stays pending, unless the answer to a commit was lost and the transaction that was made again failed
 * too: it can be decided already. The next pass tries it again after all others, so that it never keeps one waiting
 * twice.
 */
export function keepReconciling(passing: Passing) {
  const stop = new AbortController();
  const ended = repeat({ ...defaults, ...passing, stopping: stop.signal, failed: new Set() });
  return () => {
    stop.abort();
    return ended;
  };
}

async function repeat(pass: Pass) {
  const { stopping, pauseMs } = pass;
  let isReadable = true;
  while (!stopping.aborted) {
    const wasReadable = isReadable;
    isReadable = await passOnce(pass);
    if (wasReadable && !isReadable) {
      complain(pass, { msg: "pending cancellations not read", code: "cancellations_unavailable" });
    }
    await sleep(pauseMs, undefined, { signal: stopping }).catch(() => undefined);
  }
}

/** What fails by the stop is no failure. */
function complain({ stopping, log }: Pass, line: Omit<LogEntry, "level">) {
  if (!stopping.aborted) {
    log({ level: "error", ...line });
  }
}

/** Whether all that is pending could be read. */
async function passOnce(pass: Pass) {
  // Also those that are not pending any more, as when the answer to a commit was lost.
  const failedBefore = [...pass.failed];
  let after: CancellationIntent | undefined;
  do {
    const page = await readPage(pass, after);
    if (!page) {
      return false;
    }
    const others = page.filter(({ runId }) => !failedBefore.includes(runId));
    await decideEach(
      pass,
      others.map(({ runId }) => runId),
    );
    after = page.length === pass.pageSize ? page.at(-1) : undefined;
  } while (after);
  await decideEach(pass, failedBefore);
  return true;
}

function readPage(pass: Pass, after: PendingPage["after"]) {
  const page = { limit: pass.pageSize, ...(after && { after }) };
  const work = (session: Queryable) => readPendingCancellations(session, page);
  return limited(pass, signal => inTransaction(pass.host.sessions, { signal, work })).catch(() => undefined);
}

/** One after another, so that one that waits for the database takes no session from the rest. */
async function decideEach(pass: Pass, runIds: readonly string[]) {
  for (const runId of runIds) {
    if (pass.stopping.aborted) {
      return;
    }
    await decideOne(pass, runId);
  }
}

async function decideOne(pass: Pass, runId: string) {
  const { host, onDecided, failed } = pass;
  try {
    const intent = await limited(pass, signal => reconcileCancellation(host, runId, signal));
    if (intent && intent.resolution !== null) {
      onDecided(intent);
    }
    failed.delete(runId);
  } catch {
    // Told once and without the error, which can hold anything.
    if (!failed.has(runId)) {
      failed.add(runId);
      complain(pass, { msg: "cancellation not decided", code: "cancellation_undecided", runId });
    }
  }
}
