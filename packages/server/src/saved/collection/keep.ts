import { inTransaction } from "../../durable/cancellation/transaction.js";
import type { Sessions } from "../../durable/changes/transaction.js";
import { keepLooking } from "../../server/keep-looking.js";
import { logSink } from "../../server/log-sink.js";
import { deleteOldFailures } from "../../store/notices/old.js";
import { deleteOldPolls } from "../../store/polls/old.js";
import type { Queryable } from "../../store/queryable.js";
import { collectEvidence, collectSnapshots, keptMs } from "../../store/saved/collect.js";
import { lockHeads } from "../../store/saved/draft/heads.js";
import { databaseNow } from "../../store/saved/operations/live.js";
import { removeEarlierReceipts, retireReceipts } from "../../store/saved/receipts/store.js";
import type { LogEntry } from "../../server/log-sink.js";

const minuteMs = 60_000;
const hourMs = 60 * minuteMs;
/** How long one transaction may take. */
const limitMs = 30_000;

/** Whoever saves, publishes or starts a run waits while these go. A snapshot goes with all its members. */
const evidenceAtOnce = 200;
const snapshotsAtOnce = 3;

/** Longer than any interval, so a timer whose last poll went is due as it would be with it. */
export const historyMs = 30 * 24 * hourMs;
const old = { keptMs: historyMs, limit: 500 };

const none = { evidence: 0, snapshots: 0, receipts: 0, failures: 0, polls: 0 };
type Counts = typeof none;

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
  await drain("failures", session => deleteOldFailures(session, old));
  // After the receipts, each of which keeps its poll.
  await drain("polls", session => deleteOldPolls(session, old));
}

/**
 * Delete what nothing needs any more, at once and then every hour, or a minute after a failure. The database has to have
 * `occupancySchema` by then.
 * `close` begins nothing more and waits for the transaction that is under way, which its limit ends.
 */
export function keepCollecting(sessions: Sessions, sink: (entry: LogEntry) => void) {
  const log = logSink(sink);
  let isFailing = false;
  const { stop } = keepLooking(async stopping => {
    const counts = { ...none };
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
