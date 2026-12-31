import { onTestFinished, vi } from "vitest";

import type { JsonObject } from "@quasit/core";

import { localChanges } from "../../../dist/durable/changes/make.js";
import type { ChangeOwner, RunOwner } from "../../../dist/durable/changes/owner.js";
import { asAdmin } from "../store/admin.ts";
import { databaseUrl, openPool } from "../store/database.js";
import { repository } from "../ref-workspace.js";

import { taskOf } from "./graph.ts";
import { admitted, hostedDatabase, patience, scriptOf } from "./hosted.ts";
import { changeHost, createWriteTables, type Send } from "./local-writes.ts";
import { localWritesProcess } from "./local-writes-process.ts";
import { storedRun } from "./recorded.ts";

/**
 * A database in which a host executes a run that never comes to its first record, so that a test can make changes as
 * the owner that the library has made of it.
 */
export async function ownedRun() {
  const { database, revisions } = await hostedDatabase();
  await createWriteTables(database);
  const run = await admitted({ revisions }, await repository(scriptOf("jobs/root", "return {};")));
  const host = await localWritesProcess(database, { held: { at: "before", step: 0 } });
  await host.start(run);
  const claim = () => storedRun(database, run.id).then(row => row?.owner_xid);
  await vi.waitUntil(claim, patience);
  const owner: RunOwner = { kind: "run", id: run.id, claim: String(await claim()) };
  const pool = openPool(databaseUrl(database));
  onTestFinished(() => pool.end());
  return { database, pool, owner };
}

export type OwnedRun = Awaited<ReturnType<typeof ownedRun>>;

/** What stands between one change and its commit. */
export interface Standing {
  readonly signal?: AbortSignal;
  readonly refuse?: () => void;
}

/** The changes of one execution of this owner, by the names of the tools. */
export function changesOf({ database, pool }: OwnedRun, owner: ChangeOwner, send?: Send) {
  const changes = localChanges(changeHost(database, pool, send), () => owner);
  const caller = taskOf("root");
  const change = (name: string, input: JsonObject, standing: Standing = {}) => {
    const tool = changes.tools.find(({ contract }) => contract.name === name);
    if (!tool) {
      throw new Error(`No change is called ${name}`);
    }
    const { signal = new AbortController().signal, refuse = () => undefined } = standing;
    return tool.change({ caller, binding: { alias: name, target: name }, input, signal, refuse });
  };
  return {
    held: changes.held,
    set: (key: string, value: number, standing?: Standing) =>
      change("kv/set", { namespace: "notes", key, value }, standing),
    delete: (key: string) => change("kv/delete", { namespace: "notes", key }),
    claim: (input: JsonObject, standing?: Standing) => change("lease/claim", { ttlSeconds: 600, ...input }, standing),
    release: (...keys: string[]) => change("lease/release", { keys }),
  };
}

/** How many sessions wait for a lock with a statement that begins so. */
export async function waitingWith(database: string, statement: string) {
  const query = `SELECT FROM pg_stat_activity
    WHERE datname = current_database() AND wait_event_type = 'Lock' AND starts_with(query, $1)`;
  return (await asAdmin(query, database, [statement])).rowCount;
}
