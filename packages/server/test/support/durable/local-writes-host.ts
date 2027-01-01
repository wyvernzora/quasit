import { Pool } from "pg";

import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { openDurableHost } from "../../../dist/durable/host/open.js";
import type { DurableRuns } from "../../../dist/durable/runs.js";
import { toolPolicy } from "../../../dist/engine/tools/policy.js";
import { postgresKeyValueStore } from "../../../dist/store/key-values/store.js";
import { postgresTaskRevisionStore } from "../../../dist/store/task-revisions/store.js";
import { databaseUrl } from "../store/admin.ts";

import { builtRing } from "./built-ring.ts";
import { launchedLibrary } from "./library.ts";
import { atCommit, changeHost, type Send } from "./local-writes.ts";
import { readyConnections } from "./ready-connections.ts";
import { driverOf } from "./world.ts";

/** Where the host stops for good: right before it sends a commit, or before or after it stores this step. */
export type Held = { at: "commit" } | { at: "before" | "after"; step: number };

/** What becomes of the answer to each commit. */
export type Lost = "fails" | "never comes";

export interface Opening {
  readonly held?: Held | undefined;
  readonly lost?: Lost | undefined;
}

export type HostRequest =
  | { id: number; command: "open"; database: string; options: Opening }
  | { id: number; command: "start"; run: string; input: string }
  | { id: number; command: "result"; run: string }
  | { id: number; command: "cancel"; run: string }
  | { id: number; command: "close"; graceMs: number };

let runs: DurableRuns | undefined;

const never = () => new Promise<never>(() => undefined);

/** Open the server's own host, which changes what it stores for its runs, and let runs begin. */
async function open(database: string, { held, lost }: Opening) {
  const url = databaseUrl(database);
  const pool = new Pool({ connectionString: url });
  const send: Send = async (text, query) => {
    if (text !== "COMMIT") {
      return query();
    }
    if (held?.at === "commit") {
      console.log(atCommit);
      return never();
    }
    const answer = await query();
    if (lost === "fails") {
      throw new Error("Connection terminated unexpectedly");
    }
    return lost === undefined ? answer : never();
  };
  const host = {
    keys: builtRing,
    db: pool,
    revisions: postgresTaskRevisionStore(pool),
    connections: readyConnections({ acquire: never as never }),
    keyValues: postgresKeyValueStore(pool),
    policy: toolPolicy,
    inference: driverOf({}),
    changes: changeHost(database, pool, send),
    log: (entry: object) => {
      console.log(JSON.stringify(entry));
    },
  };
  runs = await openDurableHost(host, { url, pollingIntervalMs: 20 }, { sandboxes });
  if (held && held.at !== "commit") {
    holdStoring(held);
  }
  runs.ready();
}

const sandboxes = () => createTypeScriptDriver({ timeoutMs: 600_000 });

function holdStoring({ at, step: held }: Exclude<Held, { at: "commit" }>) {
  const library = launchedLibrary();
  const store = library.recordOperationResult.bind(library);
  library.recordOperationResult = async (id, step, ...rest) => {
    if (step === held && at === "before") {
      await never();
    }
    await store(id, step, ...rest);
    if (step === held) {
      await never();
    }
  };
}

function carryOut(request: HostRequest) {
  if (request.command === "open") {
    return open(request.database, request.options);
  }
  if (request.command === "close") {
    return runs?.close(request.graceMs);
  }
  if (request.command === "cancel") {
    return runs?.cancel(request.run);
  }
  if (request.command === "result") {
    return runs?.result(request.run);
  }
  return runs?.start({ id: request.run, input: request.input, timeoutMs: 600_000, attributes: {} });
}

process.on("message", (request: HostRequest) => {
  Promise.resolve(carryOut(request)).then(
    result => process.send?.({ id: request.id, result }),
    (error: unknown) => process.send?.({ id: request.id, error: String(error) }),
  );
});
process.on("disconnect", () => process.exit());
