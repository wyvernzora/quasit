import { inTransaction } from "../../durable/cancellation/transaction.js";
import type { Sessions } from "../../durable/changes/transaction.js";
import { keepLooking } from "../../server/keep-looking.js";
import { logSink } from "../../server/log-sink.js";
import type { Queryable } from "../../store/queryable.js";
import { collectEvidence, collectSnapshots, keptMs } from "../../store/saved/collect.js";
import { lockHeads } from "../../store/saved/draft/heads.js";
import { databaseNow } from "../../store/saved/operations/live.js";
import { removeEarlierReceipts, retireReceipts } from "../../store/saved/receipts/store.js";
import type { LogEntry } from "../../triggers/run.js";

const minuteMs = 60_000;
const hourMs = 60 * minuteMs;
/** How long one transaction may take. */
const limitMs = 30_000;

/** Whoever saves, publishes or starts a run waits while these go. A snapshot goes with all its members. */
const evidenceAtOnce = 200;
const snapshotsAtOnce = 3;

type Counts = Record<"evidence" | "snapshots" | "receipts", number>;

/** Delete until nothing is left to, each time in a transaction of its own, which `stopping` does not end. */
async function collect(sessions: Sessions, stopping: AbortSignal, counts: Counts) {
  const drain = async (kind: keyof Counts, work: (session: Queryable) => Promise<number>) => {
    let gone = 1;
    while (gone > 0 && !stopping.aborted) {
      gone = await inTransaction(sessions, { signal: AbortSignal.timeout(limitMs), work });
      counts[kind] += gone;
    }
  };
  // Evidence is first, since it keeps its snapshot.
  await drain("evidence", session => collectEvidence(session, evidenceAtOnce));
  await drain("snapshots", async session => (await collectSnapshots(session, snapshotsAtOnce)).snapshots);
  await drain("receipts", async session => {
    const { restoreEpoch } = await lockHeads(session);
    return retireReceipts(session, restoreEpoch, Math.floor(await databaseNow(session)) - keptMs);
  });
  await drain("receipts", async session => removeEarlierReceipts(session, (await lockHeads(session)).restoreEpoch));
}

/**
 * Delete what nothing needs any more: evidence of checks that expired a day ago, snapshots with their versions, and the
 * receipts of commands whose windows closed a day ago. At once and then every hour, or a minute after a failure.
 * `close` begins nothing more and waits for the transaction that is under way, which its limit ends.
 */
export function keepCollecting(sessions: Sessions, sink: (entry: LogEntry) => void) {
  const log = logSink(sink);
  let isFailing = false;
  const { stop } = keepLooking(async stopping => {
    const counts = { evidence: 0, snapshots: 0, receipts: 0 };
    try {
      await collect(sessions, stopping, counts);
      isFailing = false;
      return hourMs;
    } catch {
      // Without the error, which can hold anything.
      if (!isFailing) {
        log({ level: "error", msg: "saved records not collected", code: "collection_unavailable" });
      }
      isFailing = true;
      return minuteMs;
    } finally {
      if (Object.values(counts).some(count => count > 0)) {
        log({ level: "info", msg: "saved records collected", ...counts });
      }
    }
  });
  return { close: stop };
}
