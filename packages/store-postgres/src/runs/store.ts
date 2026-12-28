import { codes, QuasitError, type RunStore } from "@quasit/core";

import { guarded, validText } from "../failure.js";
import type { Queryable } from "../queryable.js";

import { insertRun } from "./create.js";
import { columns, type RunRow, summary } from "./row.js";

// The run's row lock orders appends from every connection and instance. A sealed or unknown run matches no row.
const appendEvent = `WITH run AS (
  UPDATE quasit_runs SET events = events + 1, outcome = $3, ended_at = $4
  WHERE run_id = $1 AND outcome IS NULL AND NOT interrupted
  RETURNING events
) INSERT INTO quasit_run_events (run_id, seq, event) SELECT $1, events, $2 FROM run`;

const listRuns = `SELECT ${columns} FROM quasit_runs ORDER BY started_at DESC, run_id DESC`;
const markRuns = `UPDATE quasit_runs SET interrupted = true WHERE outcome IS NULL AND NOT interrupted RETURNING ${columns}`;

// One row per event, so the client parses each one apart instead of one array of the whole trace, which can take
// longer than the query timeout. One statement, so the summary and the events come from one snapshot.
const readRun = `SELECT ${columns}, event FROM quasit_runs LEFT JOIN quasit_run_events USING (run_id)
WHERE run_id = $1 ORDER BY seq`;

type EventRow = RunRow & { event: string | null };

/** Each statement is atomic on its own, so several instances and connections can share the tables. */
export function postgresRunStore(db: Queryable): RunStore {
  // Appends to one run wait for the previous one, so calls that are not awaited keep their order.
  const tails = new Map<string, Promise<void>>();

  async function insertEvent(runId: string, text: string, outcome: unknown, endedAt: unknown) {
    const { rowCount } = await guarded(db.query(appendEvent, [runId, text, outcome, endedAt]));
    if (rowCount !== 1) {
      throw new QuasitError(codes.invalid, "Run is missing or ended");
    }
  }

  return {
    create(header) {
      return insertRun(db, header);
    },
    async append(runId, event) {
      validText(runId);
      // Serialize now to snapshot the caller's data, and seal on the event as serialized.
      const text = JSON.stringify(event);
      const { outcome, endedAt } = sealOf(text);
      // A failed append also fails the ones queued behind it, so the trace never has a gap.
      await afterPrevious(tails, runId, () => insertEvent(runId, text, outcome, endedAt));
    },
    async *list() {
      const { rows } = await guarded(db.query(listRuns));
      for (const row of rows as RunRow[]) {
        yield summary(row);
      }
    },
    async read(runId) {
      validText(runId);
      // Parsed inside the guard, so stored text that is not JSON is kept only as the cause.
      return guarded(db.query(readRun, [runId]).then(({ rows }) => runWithEvents(rows as EventRow[])));
    },
    async interruptUnfinished() {
      const { rows } = await guarded(db.query(markRuns));
      return (rows as RunRow[]).map(summary);
    },
  };
}

/** The outcome and end time an `ended` event seals its run with, null for any other event. */
function sealOf(text: string) {
  const parsed = JSON.parse(text) as { type?: unknown; status?: unknown; at?: unknown };
  const ended = parsed.type === "ended";
  return { outcome: ended ? parsed.status : null, endedAt: ended ? parsed.at : null };
}

/** Run `write` after the previous one for `runId`, and forget the chain once it settles as the last. */
function afterPrevious(tails: Map<string, Promise<void>>, runId: string, write: () => Promise<void>) {
  const written = (tails.get(runId) ?? Promise.resolve()).then(write);
  tails.set(runId, written);
  const clear = () => {
    if (tails.get(runId) === written) {
      tails.delete(runId);
    }
  };
  void written.then(clear, clear);
  return written;
}

function runWithEvents(rows: EventRow[]) {
  const [row] = rows;
  return (
    row && {
      ...summary(row),
      events: rows.flatMap(({ event }) => (event === null ? [] : [JSON.parse(event) as never])),
    }
  );
}
