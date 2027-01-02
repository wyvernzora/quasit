import { Cron } from "croner";
import { Pool, type PoolClient } from "pg";

import { installGuarded } from "../../../dist/durable/discovery/sending/drivers.js";
import { inTransaction } from "../../../dist/durable/admission/transaction.js";
import { openSavedHost } from "../../../dist/durable/host/open.js";
import { openDatabase } from "../../../dist/durable/start-up/database.js";
import { privateTools } from "../../../dist/engine/tools/private/state.js";
import { openSchedules } from "../../../dist/saved/schedules/open.js";
import type { ServerTool } from "../../../dist/saved/start/start.js";
import { sealedSecretStore } from "../../../dist/sealing/secret-store.js";
import { postgresKeyValueStore } from "../../../dist/store/key-values/store.js";
import type { PostgresStores } from "../../../dist/store/open/postgres.js";
import type { Queryable } from "../../../dist/store/queryable.js";
import { postgresSecretStore } from "../../../dist/store/secrets/store.js";
import { fakeKey } from "../fake-key.ts";

import { builtRing } from "./built-ring.ts";
import { stopAtCuts } from "./cutting.ts";
import { log } from "./worker.ts";
import { driverOf } from "./world.ts";

export interface SavedHosting {
  /** Of the tables of an installation, in the database that has the library's too. */
  readonly url: string;
  readonly epoch: string;
  /** The names of the server's own tools, by the IDs that links have of them. */
  readonly tools: Readonly<Record<string, string>>;
}

const secretsOf = (session: Queryable) => sealedSecretStore(postgresSecretStore(session), fakeKey(9));

/** A decision as the server takes it that holds the lock, which the test's own process does. */
const withoutLock = (pool: Pool) =>
  (async work => {
    const session = await pool.connect();
    try {
      await session.query("BEGIN");
      const onSession = (operation: (session: PoolClient) => unknown) => operation(session);
      const answer = await work({ db: session, onSession } as never);
      await session.query("COMMIT");
      return answer;
    } finally {
      session.release();
    }
  }) as PostgresStores["decide"];

const serverTools = (names: SavedHosting["tools"]) =>
  Object.entries(names).flatMap(([id, name]) => {
    const tool = privateTools.get(name);
    return tool ? [{ id, tool } as ServerTool] : [];
  });

/** Open the server's own host of saved runs on an installation whose lock another process holds. Its runs stop at their cuts. */
export async function openSavedWorker({ url, epoch, tools }: SavedHosting) {
  const pool = new Pool({ connectionString: url });
  pool.on("error", () => undefined);
  const host = {
    ...{ keys: builtRing, db: pool, changes: { sessions: pool }, tools: serverTools(tools) },
    connections: await installGuarded({ decide: withoutLock(pool), secretsOf }),
    keyValues: postgresKeyValueStore(pool),
    inference: driverOf({}),
    log,
  };
  const launch = () => openSavedHost(host, { url, epoch, pollingIntervalMs: 20 });
  let runs = await launch();
  stopAtCuts();
  return {
    database: "",
    runs: () => runs,
    launch: async () => {
      runs = await launch();
    },
    shutdown: () => runs.close(0),
  };
}

/**
 * Start the runs that the schedules of an installation name, each of which names this one time. Nothing comes after the
 * commit of a slot.
 */
export async function openStalledSchedules({ url, epoch }: Omit<SavedHosting, "tools">, at: string) {
  const pool = new Pool({ connectionString: url });
  pool.on("error", () => undefined);
  const { client } = await openDatabase({ url, sessions: 2 });
  const decide = withoutLock(pool);
  const scheduling: Parameters<typeof openSchedules>[0] = {
    ...{ reads: pool, keys: builtRing, epoch, tools: [], log },
    gates: { prepare: () => ({ release: () => undefined }), isAbsent: () => false },
    contextOf: () => Promise.reject(new Error("No test is started here")),
    toolsOf: () => [],
    transact: async work => {
      await inTransaction({ client, decide }, work);
      return new Promise(() => undefined);
    },
  };
  openSchedules(scheduling, () => new Cron(at));
}
