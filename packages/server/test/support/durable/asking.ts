import { DBOS } from "@dbos-inc/dbos-sdk";
import type { PoolClient } from "pg";
import { expect, onTestFinished, vi } from "vitest";

import { readRunPage } from "../../../dist/durable/history/metadata.js";
import { classify } from "../../../dist/durable/history/summary/classification.js";
import { readFacts } from "../../../dist/durable/history/summary/facts.js";
import { postgresInterruptionStore } from "../../../dist/store/interruptions/store.js";
import { databaseUrl, openPool } from "../store/database.js";

import { ask, storedIntent } from "./cancelling.ts";
import { patience } from "./hosted.ts";
import { gate, launchedLibrary } from "./library.ts";
import type { DurableWorker } from "./worker.ts";

/** Asks for runs to be cancelled on sessions of its own, as another process does. */
export function asking(database: string) {
  const pool = openPool(databaseUrl(database));
  onTestFinished(() => pool.end());
  return {
    pool,
    ask: (id: string) => ask({ pool }, id),
    /** Resolves once it is decided what comes of the request. */
    resolution: async (id: string) => {
      await expect.poll(async () => (await storedIntent(database, id))?.resolution ?? null, patience).not.toBeNull();
      return (await storedIntent(database, id))?.resolution;
    },
  };
}

/** Hold each decision after the gate of its run was closed, until this opens or the test finishes. */
export function holdingDecisions() {
  const held = gate();
  const library = launchedLibrary();
  const isCockroach = library.isCockroach.bind(library);
  const spy = vi.spyOn(library, "isCockroach").mockImplementation(async () => {
    // The library asks the same for its own work, which goes on.
    if (new Error().stack?.includes("prepareToCancel")) {
      await held.pass();
    }
    return isCockroach();
  });
  onTestFinished(() => {
    held.open();
    spy.mockRestore();
  });
  return held;
}

/** Hold the commit of each decision, once all else of it is done, until this opens or the test finishes. */
export function holdingDecidedCommits() {
  const held = gate();
  const { pool } = launchedLibrary();
  const connect = pool.connect.bind(pool) as (...given: unknown[]) => unknown;
  const holding = (session: PoolClient) => {
    let isDecided = false;
    const query = async (text: string, values?: unknown[]) => {
      await (isDecided && text === "COMMIT" && held.pass());
      isDecided ||= text.startsWith("UPDATE quasit_run_cancellation");
      return session.query(text, values);
    };
    const release = (isBroken?: boolean) => {
      session.release(isBroken);
    };
    return Object.assign(Object.create(session) as PoolClient, { query, release });
  };
  // The library uses the same sessions for its own work, which goes on.
  const isDeciding = () => new Error().stack?.includes("reconcileCancellation") === true;
  const spy = vi
    .spyOn(pool, "connect")
    .mockImplementation(((...given: unknown[]) =>
      isDeciding() ? (connect() as Promise<PoolClient>).then(holding) : connect(...given)) as never);
  onTestFinished(() => {
    held.open();
    spy.mockRestore();
  });
  return held;
}

/** Keep the host from reading which requests are pending, until this opens or the test finishes. */
export function holdingPasses() {
  const held = gate();
  const { pool } = launchedLibrary();
  const connect = pool.connect.bind(pool) as (...given: unknown[]) => unknown;
  // The library uses the same sessions for its own work, which goes on.
  const isPass = () => new Error().stack?.includes("readPage") === true;
  const spy = vi
    .spyOn(pool, "connect")
    .mockImplementation(((...given: unknown[]) =>
      isPass() ? held.pass().then(() => connect()) : connect(...given)) as never);
  onTestFinished(() => {
    held.open();
    spy.mockRestore();
  });
  return held;
}

/** Hold the step of this number, whose place in the run is taken, before its work begins. */
export function holdingStep(id: string, step: number) {
  const held = gate();
  const library = launchedLibrary();
  const look = library.getOperationResultAndThrowIfCancelled.bind(library);
  const spy = vi.spyOn(library, "getOperationResultAndThrowIfCancelled").mockImplementation(async (...given) => {
    const found = await look(...given);
    if (given[0] === id && given[1] === step) {
      await held.pass();
    }
    return found;
  });
  onTestFinished(() => {
    held.open();
    spy.mockRestore();
  });
  return held;
}

/** What a person is told of the run. */
export async function classified({ database }: Pick<DurableWorker, "database">, id: string) {
  const { pool } = asking(database);
  const interruptions = postgresInterruptionStore(pool);
  const { runs } = await readRunPage({ library: DBOS, interruptions }, { limit: 100 });
  const run = runs.find(each => each.id === id);
  const skips = { readMany: () => Promise.resolve(new Map<string, string>()) };
  return run && classify(run, await readFacts({ db: pool, skips }, [run]));
}

/** No step hears from the library in time that its run was cancelled, until the test finishes. */
export function libraryTellsNothing() {
  const library = launchedLibrary();
  const { dbPollingIntervalCancelMs } = library;
  library.dbPollingIntervalCancelMs = 600_000;
  onTestFinished(() => {
    library.dbPollingIntervalCancelMs = dbPollingIntervalCancelMs;
  });
}
