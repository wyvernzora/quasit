import { Pool } from "pg";

import type { JsonObject, ToolPolicy } from "@quasit/core";
import { requestSender, type Sender } from "@quasit/connections";
import { createInferenceDriver } from "@quasit/driver-inference";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { guardedHolder } from "../../../dist/durable/discovery/sending/drivers.js";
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
import { hinderingSandboxes, stopAtCuts } from "./cutting.ts";
import { noting } from "./evaluated.ts";
import { holdingBefore } from "./holding.ts";
import { launchedLibrary } from "./library.ts";
import { readyConnections } from "./ready-connections.ts";
import { driverOf } from "./world.ts";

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
  /** The runs of this host stop at their cuts, and its tasks are hindered by their names. */
  readonly isHindered?: boolean;
  /** Where each request to a model goes in place of its provider, and the key for Anthropic's, if the host has one. */
  readonly models?: { readonly url: string; readonly key?: string };
}

/** How long a query of the host's own stores may take. */
export const statementTimeoutMs = 1_000;

/** What the host is given, and the counts of what it takes and asks for. */
function countedHost(url: string, { connections = {}, isRotated = false, schedule, ...options }: HostedOptions) {
  const pool = new Pool({ connectionString: url, statement_timeout: statementTimeoutMs });
  pool.on("error", () => undefined);
  const holder = guardedHolder(() => ({ value: credential }));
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
    db: options.holdsAfterMark ? unanswering(pool) : pool,
    revisions: { read },
    connections: readyConnections({ acquire: () => counted(holder.acquire(), leases) }),
    // Of this host all bindings stay granted, and the run itself is the library's.
    changes: { sessions: pool, holdPermission: () => Promise.resolve(true) },
    keyValues: postgresKeyValueStore(pool),
    policy: ((caller, binding, target) =>
      binding.target !== options.refuses && toolPolicy(caller, binding, target)) satisfies ToolPolicy,
    log: (entry: object) => {
      console.log(JSON.stringify(entry));
    },
    ...(schedule && { schedule }),
  };
  return { host, leases, asked };
}

/** Pi's own driver, which finds no credential but that key. */
async function inferenceOf({ models }: HostedOptions) {
  if (!models) {
    return driverOf({});
  }
  for (const name of Object.keys(process.env).filter(name => name.startsWith("ANTHROPIC_"))) {
    Reflect.deleteProperty(process.env, name);
  }
  if (models.key !== undefined) {
    process.env.ANTHROPIC_API_KEY = models.key;
  }
  return createInferenceDriver({});
}

/** Sends as the server does, but to this origin. */
function sendingTo(origin: string): Sender {
  const sender = requestSender();
  return { ...sender, send: ({ pathname }, ...given) => sender.send(new URL(pathname, origin), ...given) };
}

/** What makes the sandboxes, if not the server's own. */
function sandboxesOf({ isHindered, holdsBefore }: HostedOptions) {
  if (isHindered) {
    return hinderingSandboxes;
  }
  return holdsBefore === undefined
    ? undefined
    : () => holdingBefore(createTypeScriptDriver({ timeoutMs: 600_000 }), holdsBefore);
}

/** Open the server's own host of durable runs on a database that has the server's tables. */
export async function openHostedWorker(database: string, options: HostedOptions = {}) {
  const { queryTimeoutMs, pollingIntervalMs = 20 } = options;
  const url = databaseUrl(database);
  const { host, leases, asked } = countedHost(url, options);
  const inference = await inferenceOf(options);
  const { models } = options;
  const library = { url, pollingIntervalMs, sessions: 4, ...(queryTimeoutMs !== undefined && { queryTimeoutMs }) };
  const sandboxes = sandboxesOf(options);
  const launch = () =>
    openDurableHost({ ...host, inference }, library, {
      runs: ({ body, ...given }) => openDurableRuns({ ...given, body: noting(body) }),
      ...(sandboxes && { sandboxes }),
      ...(models && { sender: () => sendingTo(models.url) }),
    });
  let runs = await launch();
  countSteps(asked);
  if (options.isHindered) {
    stopAtCuts();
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

type Lease = ReturnType<ReturnType<typeof guardedHolder>["acquire"]>;

function counted(lease: Lease, leases: { acquired: number; released: number }): Lease {
  leases.acquired += 1;
  const release = () => {
    leases.released += 1;
    lease.release();
  };
  return { ...lease, release };
}
