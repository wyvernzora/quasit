import { Pool } from "pg";

import { installGuarded } from "../../../dist/durable/discovery/sending/drivers.js";
import { openSavedHost } from "../../../dist/durable/host/open.js";
import { privateTools } from "../../../dist/engine/tools/private/state.js";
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
      const answer = await work({ db: session } as never);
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
