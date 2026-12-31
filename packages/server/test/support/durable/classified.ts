import type { GetWorkflowsInput } from "@dbos-inc/dbos-sdk";

import type { RunSources } from "../../../dist/durable/history/summary/facts.js";
import { applicationName } from "../../../dist/durable/library.js";
import type { RunAttributes } from "../../../dist/durable/records.js";
import { runWorkflowName } from "../../../dist/durable/workflow.js";
import { postgresInterruptionStore } from "../../../dist/store/interruptions/store.js";
import { asAdmin } from "../store/database.js";

import { change, unlaunched } from "./cancelling.ts";

export interface StoredRun {
  /** Epoch milliseconds. */
  readonly at: number;
  readonly status?: string;
  readonly attributes?: RunAttributes;
  readonly queue?: string;
  readonly epoch?: string;
  readonly workflowName?: string;
  /** Null for a workflow that names none. */
  readonly application?: string | null;
  readonly completedAt?: number;
}

/** A database on which nothing is launched, and what classified runs of it are read from. */
export async function classifiedWorld() {
  const world = await unlaunched();
  const { database, client, pool } = world;

  const store = async (id: string, { at, status = "SUCCESS", attributes, queue = "runs", ...more }: StoredRun) => {
    const { workflowName = runWorkflowName, epoch = "present", application = applicationName, completedAt } = more;
    const options = { workflowName, queueName: queue, workflowID: id, appVersion: epoch };
    await client.enqueue({ ...options, ...(attributes && { attributes }) }, "input");
    const columns = `UPDATE dbos.workflow_status SET created_at = $2, status = $3, application_name = $4, completed_at = $5
      WHERE workflow_uuid = $1`;
    await pool.query(columns, [id, at, status, application, completedAt]);
  };

  return {
    ...world,
    change: (id: string, columns: string) => change(database, id, columns),
    /** In the order given, which need not be that of a list. */
    storeAll: async (runs: Record<string, StoredRun>) => {
      for (const [id, run] of Object.entries(runs)) {
        await store(id, run);
      }
    },
    mark: (id: string) =>
      asAdmin("INSERT INTO quasit_run_interruption VALUES ($1, 5, 'timeout', 1, '0', 1)", database, [id]),
  };
}

export type ClassifiedWorld = Awaited<ReturnType<typeof classifiedWorld>>;

/** Take away what holds a run's input, its result, its journal and its tasks, so that any look at one fails. */
export async function withoutPayloads({ pool }: ClassifiedWorld) {
  await pool.query("ALTER TABLE dbos.workflow_status DROP COLUMN inputs, DROP COLUMN output, DROP COLUMN error");
  for (const table of ["workflow_input", "workflow_output", "operation_outputs"]) {
    await pool.query(`ALTER TABLE dbos.${table} RENAME TO ${table}_away`);
  }
  await pool.query("ALTER TABLE quasit_task_revisions RENAME TO quasit_task_revisions_away");
}

/** What runs are read from, with these skips, told whichever runs are asked about, and all that was asked of it. */
export function recordedSources({ client, pool }: ClassifiedWorld, skips: Record<string, string> = {}) {
  const listings: GetWorkflowsInput[] = [];
  const statements: string[] = [];
  const skipsAsked: (readonly string[])[] = [];
  const db = {
    query: (text: string, values?: unknown[]) => {
      statements.push(text);
      return pool.query(text, values);
    },
  };
  const sources: RunSources = {
    library: {
      listWorkflows: options => {
        // Copied, since the library writes its defaults into them.
        listings.push({ ...options });
        return client.listWorkflows(options);
      },
    },
    interruptions: postgresInterruptionStore(db),
    db,
    skips: {
      readMany: ids => {
        skipsAsked.push(ids);
        return Promise.resolve(new Map(Object.entries(skips)));
      },
    },
  };
  return { sources, listings, statements, skipsAsked };
}
