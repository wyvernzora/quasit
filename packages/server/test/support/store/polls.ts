import type { PoolClient } from "pg";
import { expect } from "vitest";

import type { Json } from "@quasit/core";

import { inTransaction } from "../../../dist/durable/admission/transaction.js";
import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import type { PollOwner } from "../../../src/durable/changes/owner.js";
import type { PostgresStores } from "../../../src/store/open/postgres.js";
import { failureEventTables } from "../../../src/store/notices/events.js";
import { occupancySchema } from "../../../src/store/occupancy/schema.js";
import { chooseCursor } from "../../../src/store/polls/choose.js";
import { readCursor } from "../../../src/store/polls/cursor.js";
import { decideAttempt, type PollEnd, type PollTarget } from "../../../src/store/polls/decide.js";
import { decodeCursor, encodeCursor } from "../../../src/store/polls/encoded.js";
import type { LivePoll, Present } from "../../../src/store/polls/live.js";
import { type PollRequest, reservePoll } from "../../../src/store/polls/reserve.js";
import { requestStop } from "../../../src/store/polls/stop.js";
import type { Confirmation, Observation } from "../../../src/triggers/progress/choice.js";
import { type decisions, replace, runNamed } from "../durable/decisions.js";
import { savedWorkspace } from "../durable/saves.js";
import { stream } from "../trigger-progress.js";

const workflowId = "workflow-1";
const { account, destination, sourceClosureDigest, format, contract, settingsDigest } = stream;
export const evidence = { account, destination, sourceClosureDigest, format, contract, settingsDigest };

/** A workflow that polls the stream of the other tests, without overlap. */
const polling: LivePoll = {
  ...{ sourceId: "inbox/claim", targetId: "inbox/answer", binding: "bound" },
  ...{ evidence, enabled: true, overlap: false },
  names: { workflow: "Inbox", source: "inbox/new", target: "inbox/reply" },
};

export const timed = (given: Partial<PollRequest> = {}): PollRequest => ({
  ...{ decisionId: "poll-1", workflowId, actionGeneration: 3n },
  origin: { kind: "timer", timerGeneration: 5n },
  ...given,
});

const tables = [
  ...["quasit_workflow_guard", "quasit_cursor", "quasit_poll_attempt", "quasit_workflow_occupancy"],
  ...["quasit_failure_episode", "quasit_failure_event"],
];

/** A poll that is asked for by a command, which has a receipt. */
export const asked = { kind: "request", restoreEpoch: "0", requestId: "request-1" } as const;

const insertReceipt = `INSERT INTO quasit_command_receipt VALUES ($1, $2, 1, sha256('command'))`;

const readProgress = `SELECT revision, cursor, last_poll_at IS NOT NULL AS polled,
  convert_from(stream, 'UTF8')::json ->> 'sourceClosureDigest' AS closure FROM quasit_cursor`;

const endAttempt = "UPDATE quasit_poll_attempt SET disposition = 'empty', decided_at = 0 WHERE decision_id = $1";
const endSegment = "UPDATE quasit_workflow_occupancy SET end_at = start_at WHERE execution_id = $1";

/** Whether the workflow has an unfinished failure of its source and an unfinished refusal of its target. */
const readHealth = `SELECT
  EXISTS (SELECT FROM quasit_failure_episode WHERE kind = 'source_failure' AND failing) AS source,
  EXISTS (SELECT FROM quasit_failure_episode WHERE kind = 'target_refusal' AND failing) AS target`;

interface StoredProgress {
  readonly revision: string;
  readonly cursor: Buffer | null;
  readonly polled: boolean;
  readonly closure: string;
}

interface Deciding {
  readonly settled?: boolean;
  readonly database?: Awaited<ReturnType<ReturnType<typeof decisions>["openStores"]>>["database"];
}

/** An installation with one workflow, whose action has the generation 3 and whose timer has 5. */
export async function polledWorkspace(url: string, opening: Pick<ReturnType<typeof decisions>, "openStores">) {
  const workspace = await savedWorkspace(url, opening);
  const { pool } = workspace;
  await pool.query(`${occupancySchema}; ${failureEventTables}`);
  await pool.query("INSERT INTO quasit_workflow_guard VALUES ($1, 3, 5, 0, false)", [workflowId]);
  const live: { now: LivePoll | undefined } = { now: polling };
  const present: Present = () => Promise.resolve(live.now);

  /** Do the work in a transaction of a session that is not the server's. */
  async function asRival<Result>(work: (session: PoolClient) => Promise<Result>) {
    const session = await pool.connect();
    try {
      await session.query("BEGIN");
      const result = await work(session);
      await session.query("COMMIT");
      return result;
    } catch (error) {
      await session.query("ROLLBACK");
      throw error;
    } finally {
      session.release();
    }
  }

  const query = async (sql: string, ...values: unknown[]) => (await pool.query(sql, values)).rows as unknown[];

  async function reserve(request = timed(), { decide }: Pick<PostgresStores, "decide"> = workspace.stores) {
    return decide(({ db }) => reservePoll(db, request, present));
  }

  /** Do the work on the server's session, whose next commit never arrives, or arrives and only its answer is lost. */
  async function loseCommit(arrives: boolean, work: () => Promise<unknown>) {
    replace(workspace.session, "COMMIT", async query => {
      await (arrives && query("COMMIT"));
      throw new Error("Query read timeout");
    });
    await expect(work()).rejects.toThrow(UnknownCommitError);
  }

  return {
    ...workspace,
    live,
    present,
    loseCommit,
    asRival,
    change: (given: Partial<LivePoll>) => {
      live.now = live.now && { ...live.now, ...given };
    },
    reserve,
    /** The owner of a poll that is reserved now. */
    reserved: async (request = timed()) => {
      const reserving = await reserve(request);
      if (reserving.state !== "reserved") {
        throw new Error(`The poll is not reserved: ${JSON.stringify(reserving)}`);
      }
      return reserving.owner;
    },
    /** Decide a poll that has settled, whose target is open, unless anything else is given. */
    decide: (
      owner: PollOwner,
      result: PollEnd["result"],
      { settled = true, database = workspace.database, ...target }: Partial<PollTarget> & Deciding = {},
    ) =>
      inTransaction(database, ({ db, enqueue }) => {
        const { runId = "run-1", available = () => Promise.resolve({ kind: "open" }) } = target;
        const queue = () => enqueue(runNamed(runId), "input");
        const run: PollTarget = { runId, available, enqueue: target.enqueue ?? queue };
        return decideAttempt(db, { owner, result, settled }, { present, target: run });
      }),
    /** What an operator is shown now. */
    observed: async (): Promise<Observation> => {
      const key = { workflowId, sourceId: polling.sourceId };
      const saved = await readCursor(pool, key);
      const [{ id }] = (await query("SELECT live_activation AS id FROM quasit_workspace")) as [{ id: string }];
      const [{ action }] = (await query("SELECT action_generation AS action FROM quasit_workflow_guard")) as [
        { action: string },
      ];
      const currentStream = { ...(live.now ?? polling).evidence, ...key };
      const { revision: cursorRevision, stream: savedStream } = saved ?? { revision: 0n, stream: currentStream };
      return { live: id, actionGeneration: BigInt(action), cursorRevision, savedStream, currentStream };
    },
    choose: (choice: "keep" | "clear", observed: Observation) => {
      const confirmation: Confirmation =
        choice === "keep" ? { choice, observed, authorized: true, attestedCompatible: true } : { choice, observed };
      return workspace.stores.decide(({ db }) => chooseCursor(db, { workflowId, confirmation }, present));
    },
    stop: (id: string) => workspace.stores.decide(({ db }) => requestStop(db, id)),
    health: async () => (await query(readHealth))[0],
    /** What is kept of the workflow with its failures. */
    told: () =>
      query(`SELECT failed_task_id AS "failedTaskId", task, source, name FROM quasit_failure_event ORDER BY kind`),
    /** How many runs of this ID the library has. */
    runs: async (id: string) => (await query("SELECT FROM dbos.workflow_status WHERE workflow_uuid = $1", id)).length,
    /** Every row that a poll could write, as text. */
    rows: async () => {
      const all = tables.map(table => `SELECT '${table}' AS "table", saved::text AS row FROM ${table} AS saved`);
      return query(`${all.join(" UNION ALL ")} ORDER BY 1, 2`);
    },
    /** A receipt of the command that asks for a poll, which is still pending. */
    receive: () => query(insertReceipt, asked.restoreEpoch, asked.requestId),
    /** Put the cursor there as if a poll had returned it. */
    returned: (cursor: Json) => query("UPDATE quasit_cursor SET cursor = $1", encodeCursor(cursor)),
    /** End a poll as if it had found nothing. */
    end: async (id: string) => {
      await query(endAttempt, id);
      await query(endSegment, id);
    },
    /** The cursor is undefined where there is none. */
    progress: async () => {
      const [{ cursor, ...progress }] = (await query(readProgress)) as [StoredProgress];
      return { ...progress, cursor: cursor ? decodeCursor(cursor) : undefined };
    },
    polls: async () =>
      query(`SELECT decision_id AS id, disposition, reason, run_id AS "runId" FROM quasit_poll_attempt
        ORDER BY reserved_at, decision_id`),
    /** What the workflow's polls and runs occupy, and what has ended. */
    occupied: async () =>
      query(`SELECT execution_id AS id, phase, end_at IS NULL AS "isOpen" FROM quasit_workflow_occupancy
        ORDER BY start_at, phase`),
  };
}

export type PolledWorkspace = Awaited<ReturnType<typeof polledWorkspace>>;
