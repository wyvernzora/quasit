import { NodePostgresDataSource } from "@dbos-inc/node-pg-datasource";

import { codes, QuasitError } from "@quasit/core";

import { postgresKeyValueStore } from "../../../dist/store/key-values/store.js";
import { postgresLeaseStore } from "../../../dist/store/leases/store.js";
import type { Queryable } from "../../../dist/store/queryable.js";
import { localChange } from "../../../dist/durable/local-change.js";
import type { RunBody } from "../../../dist/durable/workflow.js";
import { asAdmin } from "../store/admin.ts";

import { record, released } from "./recorded.ts";

export const ttlSeconds = 600;

interface Kill {
  /** Just before the commit is sent, or once the server has confirmed it and before whoever sent it hears of that. */
  readonly moment: "before" | "after";
}

let kill: (Kill & { readonly change: string }) | undefined;

/** Kill this process around the next commit after the change of that name has begun: of its answer or of its failure. */
export function killIn(change: string, options: Kill) {
  kill = { change, ...options };
}

function killAround(db: Queryable, moment: Kill["moment"]) {
  const query = db.query.bind(db);
  db.query = async (text, values) => {
    const isCommit = text.trim() === "COMMIT";
    if (isCommit && moment === "before") {
      process.kill(process.pid, "SIGKILL");
    }
    const result = await query(text, values);
    if (isCommit) {
      process.kill(process.pid, "SIGKILL");
    }
    return result;
  };
}

/** Make changes for one run. Each execution is recorded, and stays open while `<run> <change>` is held. */
const changesOf = (database: string, run: string) => async (name: string, change: (db: Queryable) => Promise<object>) =>
  JSON.parse(
    await localChange(name, async db => {
      await record(database, run, name);
      if (kill?.change === name) {
        // The transaction's own client, since `db` does not see the commit.
        killAround(NodePostgresDataSource.client, kill.moment);
      }
      const answer = await change(db);
      await released(`${run} ${name}`, database);
      return JSON.stringify(answer);
    }),
  ) as unknown;

type Change = ReturnType<typeof changesOf>;

async function claim(db: Queryable) {
  const at = Date.now();
  return { at, won: await postgresLeaseStore(db, () => at).claim(["a", "b"], ttlSeconds, 2) };
}

async function set(db: Queryable) {
  const at = Date.now();
  await postgresKeyValueStore(db, () => at).set("test", "entry", "value", ttlSeconds);
  return { at };
}

/** In each thing that fails below, where no table of the library may show it. */
export const sentinel = "sentinel";

const postgresError = (code: string) => Object.assign(new Error(sentinel), { code });

/** Changes that fail, by name, each once it has claimed leases. */
const failing: Record<string, (db: Queryable) => Promise<unknown>> = {
  "duplicate key": db => db.query("INSERT INTO quasit_secrets VALUES ($1, '', 0), ($1, '', 0)", [sentinel]),
  "bad value": db => db.query("SELECT $1::integer", [sentinel]),
  coded: () => Promise.reject(new QuasitError(codes.limit, sentinel, { cause: new Error(sentinel) })),
  plain: () => Promise.reject(new Error(sentinel)),
  /** The store sends the last claim after the first has failed. */
  "one of three": db => {
    const leases = postgresLeaseStore(db);
    return Promise.all(["not text\0", "c", "d"].map(key => leases.claim([key], ttlSeconds, 1)));
  },
};

/** Changes that fail the first two times they are executed, with what the data source retries. */
function retryable() {
  let executions = 0;
  const failTwice = (error: Error) => () => (++executions > 2 ? Promise.resolve() : Promise.reject(error));
  return {
    serialization: failTwice(postgresError("40001")),
    "wrapped deadlock": failTwice(new Error(sentinel, { cause: postgresError("40P01") })),
  };
}

/** What a body gets for a change that fails: all that the error has. */
async function failureOf(change: Change, name: string, fail: (db: Queryable) => Promise<unknown>) {
  try {
    await change(name, async db => {
      await claim(db);
      await fail(db);
      return {};
    });
    return "none";
  } catch (error) {
    const { name: errorName, message, stack } = error as Error;
    return { ...(error as object), name: errorName, message, stack };
  }
}

async function failEach(change: Change, changes: typeof failing) {
  const failures: Record<string, unknown> = {};
  for (const [name, fail] of Object.entries(changes)) {
    failures[name] = await failureOf(change, name, fail);
  }
  return { failures, claim: await change("claim", claim) };
}

/** What a run does, by its input. */
const scripts = {
  claimThenSet: async (change: Change) => ({ claim: await change("claim", claim), set: await change("set", set) }),
  claimAndSetAtOnce: async (change: Change) => {
    const [claimed, setAt] = await Promise.all([change("claim", claim), change("set", set)]);
    return { claim: claimed, set: setAt };
  },
  recordFailure: (change: Change, database: string, run: string) =>
    change("claim", claim).catch(async (error: unknown) => {
      await record(database, run, String(error));
      throw error;
    }),
  failThenClaim: (change: Change) => failEach(change, failing),
  failRetryably: (change: Change) => failEach(change, retryable()),
  letFailureEscape: (change: Change) => change("fail", db => claim(db).then(() => Promise.reject(new Error(sentinel)))),
  /** Use the connection of a change that has ended: at once, and again when `<run> late` is not held. */
  useLate: async (change: Change, database: string, run: string) => {
    const lent: Queryable[] = [];
    await change("lend", db => Promise.resolve({ lent: lent.push(db) }));
    const insert = "INSERT INTO quasit_leases VALUES ($1, 1e15)";
    const use = (key: string) => lent[0]?.query(insert, [key]).then(() => "stored", String);
    const atOnce = await use("c");
    await released(`${run} late`, database);
    return [atOnce, await use("d")];
  },
  /** Claim the keys that name the run in that order, with a halt between them while `<run> between` is held. */
  claimInOrder: (change: Change, database: string, run: string) =>
    change("claim", async db => {
      const leases = postgresLeaseStore(db);
      const [first = "", second = ""] = run;
      const won = await leases.claim([first], ttlSeconds, 1);
      await released(`${run} between`, database);
      won.push(...(await leases.claim([second], ttlSeconds, 1)));
      await record(database, run, "claimed");
      return won;
    }),
};

export const isChangeScript = (input: string): input is keyof typeof scripts => input in scripts;

/** A body that makes local changes with the stores of leases and key-value entries, and answers what they answered. */
export function changingBody(database: string): RunBody {
  return async (id, input) =>
    JSON.stringify(await scripts[input as keyof typeof scripts](changesOf(database, id), database, id));
}

/** What the tables that the changes write to hold. */
export async function changed(database: string) {
  const leases = await asAdmin("SELECT key, expires_at FROM quasit_leases ORDER BY key", database);
  const entries = await asAdmin("SELECT key, value, expires_at FROM quasit_kv", database);
  return { leases: leases.rows as unknown[], entries: entries.rows as unknown[] };
}

/** The rows, as text, in which the library keeps the outcomes of the run's changes until it ends. */
export async function completions(database: string, run: string) {
  const kept = `SELECT kept::text AS row FROM dbos.transaction_completion kept WHERE workflow_id = $1`;
  return rowsAsText(await asAdmin(kept, database, [run]));
}

/** The rows, as text, in which the library keeps the run's steps. */
export async function steps(database: string, run: string) {
  const kept = `SELECT kept::text AS row FROM dbos.operation_outputs kept WHERE workflow_uuid = $1`;
  return rowsAsText(await asAdmin(kept, database, [run]));
}

const rowsAsText = ({ rows }: { rows: unknown[] }) => (rows as { row: string }[]).map(({ row }) => row);
