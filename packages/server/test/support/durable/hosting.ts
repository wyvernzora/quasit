import { DBOSExecutor } from "@dbos-inc/dbos-sdk/internal/dbos-executor";
import { Pool } from "pg";

import type { JsonObject, ToolPolicy } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { connectionHolder } from "../../../dist/connections/holder.js";
import { openDurableHost } from "../../../dist/durable/host/open.js";
import { KeyRing } from "../../../dist/durable/key-ring.js";
import type { ReadSchedule } from "../../../dist/durable/patient-read.js";
import { openDurableRuns } from "../../../dist/durable/runs.js";
import { toolPolicy } from "../../../dist/engine/tools/policy.js";
import { postgresKeyValueStore } from "../../../dist/store/key-values/store.js";
import type { Queryable } from "../../../dist/store/queryable.js";
import { postgresTaskRevisionStore } from "../../../dist/store/task-revisions/store.js";
import { fakeKey } from "../fake-key.ts";
import { databaseUrl } from "../store/admin.ts";

import { builtRing } from "./built-ring.ts";
import { noting } from "./evaluated.ts";
import { holdingBefore } from "./holding.ts";

/** The ring after another key was made the current one. */
export const rotatedRing = new KeyRing("fake-new", { fake: fakeKey(1), "fake-new": fakeKey(2) });

/** What the connections of these hosts send, which nothing may keep or log. */
export const credential = "fake-credential-sentinel";

export interface HostedOptions {
  /** The entries of the settings, by their name. */
  readonly connections?: JsonObject;
  readonly isRotated?: boolean;
  readonly schedule?: ReadSchedule;
  readonly queryTimeoutMs?: number;
  readonly pollingIntervalMs?: number;
  /** A target that the host's policy no longer grants. */
  readonly refuses?: string;
  /** The alias of the calls that the tasks of this host never come to make. */
  readonly holdsBefore?: string;
  /** No run of this host hears that it was marked as interrupted. */
  readonly holdsAfterMark?: boolean;
  /** No run of this host hears that its step of this number was stored. */
  readonly holdsAfterStep?: number;
}

/** How long a query of the host's own stores may take. */
export const statementTimeoutMs = 1_000;

/** Open the server's own host of durable runs on a database that has the server's tables. */
export async function openHostedWorker(database: string, options: HostedOptions = {}) {
  const { connections = {}, isRotated = false, schedule, queryTimeoutMs, pollingIntervalMs = 20 } = options;
  const { refuses, holdsBefore, holdsAfterMark = false, holdsAfterStep } = options;
  const url = databaseUrl(database);
  const pool = new Pool({ connectionString: url, statement_timeout: statementTimeoutMs });
  pool.on("error", () => undefined);
  const holder = connectionHolder(() => ({ value: credential }));
  holder.apply(connections, { tasks: new Map(), mounts: [] });
  const leases = { acquired: 0, released: 0 };
  /** The reads of stored tasks and of saved steps, and the steps that were begun, whether they were saved or not. */
  const asked = { tasks: 0, saved: 0, begun: 0 };
  const store = postgresTaskRevisionStore(pool);
  const read: typeof store.read = revisions => {
    asked.tasks += 1;
    return store.read(revisions);
  };
  const host = {
    keys: isRotated ? rotatedRing : builtRing,
    db: holdsAfterMark ? unanswering(pool) : pool,
    revisions: { read },
    connections: { acquire: () => counted(holder.acquire(), leases) },
    keyValues: postgresKeyValueStore(pool),
    policy: ((caller, binding, target) =>
      binding.target !== refuses && toolPolicy(caller, binding, target)) satisfies ToolPolicy,
    log: (entry: object) => {
      console.log(JSON.stringify(entry));
    },
    ...(schedule && { schedule }),
  };
  const library = { url, pollingIntervalMs, sessions: 4, ...(queryTimeoutMs !== undefined && { queryTimeoutMs }) };
  const launch = () =>
    openDurableHost(host, library, {
      runs: ({ body, ...given }) => openDurableRuns({ ...given, body: noting(body) }),
      ...(holdsBefore !== undefined && {
        sandboxes: () => holdingBefore(createTypeScriptDriver({ timeoutMs: 600_000 }), holdsBefore),
      }),
    });
  let runs = await launch();
  countSteps(asked);
  if (holdsAfterStep !== undefined) {
    holdAfterStep(holdsAfterStep);
  }
  return {
    database,
    runs: () => runs,
    leases,
    asked,
    launch: async () => {
      runs = await launch();
    },
    shutdown: () => runs.close(0),
  };
}

/** Carries out each statement, and never says so of one that writes. */
const unanswering = (db: Queryable): Queryable => ({
  query: async (text, values) => {
    const answer = await db.query(text, values);
    return text.includes("INSERT") ? new Promise(() => undefined) : answer;
  },
});

/** Never say that a step of this number was stored. */
function holdAfterStep(held: number) {
  const library = launchedLibrary();
  const store = library.recordOperationResult.bind(library);
  library.recordOperationResult = async (id, step, ...rest) => {
    await store(id, step, ...rest);
    if (step === held) {
      await new Promise(() => undefined);
    }
  };
}

function launchedLibrary() {
  const library = DBOSExecutor.globalInstance?.systemDatabase;
  if (!library) {
    throw new Error("The library is not launched");
  }
  return library;
}

/** Count what the library that is launched reads and begins of its runs' steps. */
function countSteps(asked: { saved: number; begun: number }) {
  const library = launchedLibrary();
  const readAll = library.getAllOperationResults.bind(library);
  library.getAllOperationResults = (...given) => {
    asked.saved += 1;
    return readAll(...given);
  };
  // The library asks for the result of each step before it begins it.
  const readOne = library.getOperationResultAndThrowIfCancelled.bind(library);
  library.getOperationResultAndThrowIfCancelled = (...given) => {
    asked.begun += 1;
    return readOne(...given);
  };
}

type Lease = ReturnType<ReturnType<typeof connectionHolder>["acquire"]>;

function counted(lease: Lease, leases: { acquired: number; released: number }): Lease {
  leases.acquired += 1;
  const release = () => {
    leases.released += 1;
    lease.release();
  };
  return { ...lease, release };
}
