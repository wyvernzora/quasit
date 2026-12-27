import { codes, QuasitError, type RunStore } from "@quasit/core";

import { failure, guarded, validText } from "./failure.js";
import type { Queryable } from "./queryable.js";
import { columns, type RunRow, summary } from "./run-row.js";

/** The object name of a commit in a SHA-1 or a SHA-256 repository, as every adapter checks it. */
const objectName = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A SHA-256 digest, as every adapter checks an overlay's. */
const digest = /^[0-9a-f]{64}$/;

// The run's row lock orders appends from every connection and instance. A sealed or unknown run matches no row.
const appendEvent = `WITH run AS (
  UPDATE quasit_runs SET events = events + 1, outcome = $3, ended_at = $4
  WHERE run_id = $1 AND outcome IS NULL AND NOT interrupted
  RETURNING events
) INSERT INTO quasit_run_events (run_id, seq, event) SELECT $1, events, $2 FROM run`;

const createRun = `INSERT INTO quasit_runs
(run_id, task, started_at, commit, test, overlay_digest, workflow_id, workflow_name, origin, failed_run)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`;
const listRuns = `SELECT ${columns} FROM quasit_runs ORDER BY started_at DESC, run_id DESC`;
const markRuns = `UPDATE quasit_runs SET interrupted = true WHERE outcome IS NULL AND NOT interrupted RETURNING ${columns}`;

// One row per event, so the client parses each one apart instead of one array of the whole trace, which can take
// longer than the query timeout. One statement, so the summary and the events come from one snapshot.
const readRun = `SELECT ${columns}, event FROM quasit_runs LEFT JOIN quasit_run_events USING (run_id)
WHERE run_id = $1 ORDER BY seq`;

/** Each statement is atomic on its own, so several instances and connections can share the tables. */
export function postgresRunStore(db: Queryable): RunStore {
  // Appends to one run wait for the previous one, so calls that are not awaited keep their order.
  const tails = new Map<string, Promise<void>>();

  async function insert(runId: string, text: string, outcome: unknown, endedAt: unknown) {
    const { rowCount } = await guarded(db.query(appendEvent, [runId, text, outcome, endedAt]));
    if (rowCount !== 1) throw new QuasitError(codes.invalid, "Run is missing or ended");
  }

  return {
    async create({ runId, task, startedAt, commit, test, overlayDigest, workflow, origin, failedRun }) {
      validText(runId, task, ...(workflow ? [workflow.id, workflow.name] : []));
      if (failedRun !== undefined) validText(failedRun);
      if (commit !== undefined && (typeof commit !== "string" || !objectName.test(commit)))
        throw new QuasitError(codes.invalid, "Commit is not a hexadecimal object name");
      if (overlayDigest !== undefined && (typeof overlayDigest !== "string" || !digest.test(overlayDigest)))
        throw new QuasitError(codes.invalid, "Overlay digest is not a hexadecimal SHA-256 digest");
      try {
        const named = [workflow?.id ?? null, workflow?.name ?? null];
        await db.query(createRun, [
          runId,
          task,
          startedAt,
          commit ?? null,
          test === true,
          overlayDigest ?? null,
          ...named,
          origin ?? null,
          failedRun ?? null,
        ]);
      } catch (error) {
        if ((error as { code?: unknown }).code === "23505") throw new QuasitError(codes.invalid, "Duplicate run");
        throw failure(error);
      }
    },
    async append(runId, event) {
      validText(runId);
      // Serialize now to snapshot the caller's data, and seal on the event as serialized.
      const text = JSON.stringify(event);
      const parsed = JSON.parse(text) as { type?: unknown; status?: unknown; at?: unknown };
      const [outcome, endedAt] = parsed.type === "ended" ? [parsed.status, parsed.at] : [null, null];
      // A failed append also fails the ones queued behind it, so the trace never has a gap.
      const write = (tails.get(runId) ?? Promise.resolve()).then(() => insert(runId, text, outcome, endedAt));
      tails.set(runId, write);
      const clear = () => {
        if (tails.get(runId) === write) tails.delete(runId);
      };
      void write.then(clear, clear);
      await write;
    },
    async *list() {
      const { rows } = await guarded(db.query(listRuns));
      for (const row of rows as RunRow[]) yield summary(row);
    },
    async read(runId) {
      validText(runId);
      // Parsed inside the guard, so stored text that is not JSON is kept only as the cause.
      return guarded(
        db.query(readRun, [runId]).then(({ rows }) => {
          const events = rows as (RunRow & { event: string | null })[];
          const [row] = events;
          return (
            row && {
              ...summary(row),
              events: events.flatMap(({ event }) => (event === null ? [] : [JSON.parse(event) as never])),
            }
          );
        }),
      );
    },
    async interruptUnfinished() {
      const { rows } = await guarded(db.query(markRuns));
      return (rows as RunRow[]).map(summary);
    },
  };
}
