import { openPostgres } from "../../../dist/store/open/postgres.js";
import type { ReadSchedule } from "../../../dist/durable/patient-read.js";
import type { LibraryOptions } from "../../../dist/durable/library.js";
import { localChangePool } from "../../../dist/durable/local-change.js";
import { type DurableRuns, openDurableRuns } from "../../../dist/durable/runs.js";
import type { StartUpOptions } from "../../../dist/durable/start-up/decision.js";
import type { RunBody } from "../../../dist/durable/workflow.js";
import { asAdmin, databaseUrl } from "../store/admin.ts";

import { admissions, admittedBody } from "./admitted.ts";
import { changingBody, isChangeScript } from "./changing.ts";
import { evaluatedBody, isEnvelope } from "./evaluated.ts";
import { recordedBody, recordTables } from "./recorded.ts";

/** The library keeps one of these to listen for notifications and one for its background jobs. */
const librarySessions = 4;

/** The most sessions one worker holds on its database. */
export const sessionsPerWorker = librarySessions + localChangePool.max;

/** How long a worker that is shut down lets what is running finish. */
const graceMs = 5_000;

/** What a test may change about a launch. */
export type LaunchOptions = Pick<LibraryOptions, "epoch" | "queues" | "concurrency" | "queryTimeoutMs"> &
  StartUpOptions & { readonly schedule?: ReadSchedule };

/** The log of the runs, on the console. */
export const log = (entry: object) => {
  console.log(JSON.stringify(entry));
};

/** Why this process opens no worker: the library keeps its runtime in globals, so it has one, or failed to launch one. */
let refusal: Error | undefined;

/**
 * Create the database and launch the library on it. A database that exists is refused, so the worker only ever uses,
 * and `close()` only ever drops, one of its own. `close()` first lets what is running finish.
 */
export async function openDurableWorker(database: string, options: LaunchOptions = {}, open = openDurableRuns) {
  if (refusal) {
    throw refusal;
  }
  await asAdmin(`CREATE DATABASE ${database}`);
  const drop = () => asAdmin(`DROP DATABASE ${database} WITH (FORCE)`);
  try {
    await createTables(database);
    const worker = await reopenDurableWorker(database, options, open);
    const close = async () => {
      try {
        await worker.shutdown();
      } finally {
        await drop();
      }
    };
    return { ...worker, close };
  } catch (error) {
    refusal = error instanceof Error ? error : new Error(String(error));
    // Why the launch failed is what is worth reading, also when the drop then fails.
    await drop().catch(() => undefined);
    throw refusal;
  }
}

/** Launch the library on a database that another worker created, and leave it there. */
export async function reopenDurableWorker(
  database: string,
  { schedule, ...options }: LaunchOptions = {},
  open = openDurableRuns,
) {
  refusal = new Error("This process already has a durable worker");
  const url = databaseUrl(database);
  const recorded = recordedBody(database);
  const changing = changingBody(database);
  const evaluated = evaluatedBody(database, schedule);
  const bodyOf = (input: string) => (isChangeScript(input) ? changing : isEnvelope(input) ? evaluated : recorded);
  const admitted = admittedBody(database);
  const body: RunBody = (id, input, ...given) => (admissions.has(id) ? admitted : bodyOf(input))(id, input, ...given);
  const launch = () => open({ url, body, log, pollingIntervalMs: 20, sessions: librarySessions, ...options });
  let runs: DurableRuns = await launch();
  return {
    database,
    runs: () => runs,
    launch: async () => {
      runs = await launch();
    },
    shutdown: () => runs.close(graceMs),
  };
}

async function createTables(database: string) {
  const stores = await openPostgres(databaseUrl(database));
  await stores.close();
  await asAdmin(recordTables, database);
}

export type DurableWorker = Awaited<ReturnType<typeof openDurableWorker>>;
