import {
  inTransaction,
  type Transaction,
  type TransactionDatabase,
} from "../../../dist/durable/admission/transaction.js";
import { recordFailure } from "../../../src/runs/episodes/subject.js";
import { decideNotice, type Deciding } from "../../../src/runs/notices/decide.js";
import {
  type FailureEvent,
  type FailureKey,
  type RunFacts,
  storeRecovery,
  storeRunFailure,
  type SubjectFailure,
} from "../../../src/store/notices/events.js";
import { pendingFailures } from "../../../src/store/notices/pending.js";
import { type decisions, runNamed } from "../durable/decisions.js";
import { completed as completedSave, createTask } from "../durable/saves.js";

import { completed, operatingWorkspace } from "./operations.js";

const server = { op: "setServer", limits: {}, captureConversation: false, maxSessions: null } as const;
const queued = `SELECT run.workflow_uuid AS id, input.inputs::json #>> '{json,0}' AS notice FROM dbos.workflow_status AS run
JOIN dbos.workflow_input AS input USING (workflow_uuid) ORDER BY run.created_at, id`;

/** What fails in most tests: a connection, which names no task. */
export const broken = (id: string, name = id): SubjectFailure => ({ kind: "connection", id, name });

function keyOf(event: FailureEvent | undefined): FailureKey {
  if (!event) {
    throw new Error("The failure is stored already");
  }
  const { kind, subject, episode } = event;
  return { kind, subject, episode };
}

/** A task that is told of anything, or only of what its schema says. */
const told = (name: string, input: object) => ({
  ...createTask(name, "export default () => ({});\n"),
  inputSchemaText: JSON.stringify(input),
});

/**
 * An installation with the tasks `notify`, which is its failure task, `other`, which could be, and `choosy`, which is
 * told of nothing but connections. No run is left from another test.
 */
export async function notifyingWorkspace(url: string, opening: Pick<ReturnType<typeof decisions>, "openStores">) {
  const workspace = await operatingWorkspace(url, opening);
  const { pool, publishTasks, change, save, publish, stores } = workspace;
  await pool.query("TRUNCATE dbos.workflow_status, dbos.workflow_input CASCADE");
  const any = { type: "object" };
  const choosy = { ...any, properties: { event: { type: "string", enum: ["connection broken"] } } };
  const saved = await publishTasks([told("notify", any), told("other", any), told("choosy", choosy)]);
  const idOf = (name: string) => saved[name]?.taskId ?? "";
  const tasks = { notify: idOf("notify"), other: idOf("other"), choosy: idOf("choosy") };

  const tell = async (failureTaskId: string | null) => completed(await change([{ ...server, failureTaskId }]));
  await tell(tasks.notify);

  /** What a decision is made with, whose run is queued and never started. */
  const deciding = (database: TransactionDatabase = workspace.database): Deciding => ({
    reads: pool,
    builtins: () => Promise.resolve([]),
    transact: work => inTransaction(database, work),
    prepare: ({ runId, notice }) =>
      Promise.resolve({
        admit: async ({ enqueue }: Transaction) => {
          await enqueue(runNamed(runId), JSON.stringify(notice));
          return [];
        },
      }),
  });

  return {
    ...workspace,
    tasks,
    /** Have the settings name this failure task, or none. */
    tell,
    /** Have `notify` be gone, as no publication would that is checked against the settings. */
    removeNotify: async () => {
      const removal = { op: "deleteTask", taskId: tasks.notify, cases: [], confirm: true };
      completedSave(await save({ versions: [saved.notify], edits: [removal] }));
      await publish();
    },
    deciding,
    decide: (key: FailureKey, given: Partial<Deciding> = {}) => decideNotice({ ...deciding(), ...given }, key),
    /** Store that the subject failed, and answer the key of that. */
    fail: async (subject: SubjectFailure) =>
      keyOf(await stores.decide(({ db }) => recordFailure(db, subject, undefined))),
    failRun: async (runId: string, facts: RunFacts, reason: "failed" | "interrupted" = "failed") =>
      keyOf(await stores.decide(({ db }) => storeRunFailure(db, runId, reason, facts))),
    recover: (subject: SubjectFailure) => stores.decide(({ db }) => storeRecovery(db, subject)),
    pending: () => pendingFailures(pool, { limit: 100 }),
    /** The runs that are queued, with what they are told. */
    runs: async () =>
      ((await pool.query(queued)).rows as { id: string; notice: string }[]).map(({ id, notice }) => ({
        id,
        notice: JSON.parse(notice) as unknown,
      })),
  };
}
