import { afterAll, beforeAll, beforeEach } from "vitest";

import { gitCatalog, gitRepository } from "@quasit/catalog";
import { inMemoryKeyValueStore, inMemoryLeaseStore, type TaskRevision, type TaskSnapshot } from "@quasit/core";

import { taskFormats } from "../../src/server/drivers.js";
import { type AdmissionHost, admitRun } from "../../src/durable/admission/admit.js";
import { digestOf } from "../../src/durable/admission/catalog.js";
import type { TaskPin } from "../../src/durable/frames/kinds.js";
import { keyValueTools } from "../../src/engine/tools/key-value.js";
import { leaseTools } from "../../src/engine/tools/lease.js";
import { toolPolicy } from "../../src/engine/tools/policy.js";
import { applySchema } from "../../src/store/schema.js";
import { postgresTaskRevisionStore, type TaskRevisionStore } from "../../src/store/task-revisions/store.js";

import { openPool, withPostgres } from "./store/database.js";
import { binding, manifest } from "./check-workspace.js";
import { repository } from "./ref-workspace.js";

interface StoredRevisions {
  readonly store: TaskRevisionStore;
  /** The revisions in the table, in order. */
  rows(): Promise<string[]>;
  delete(revision: string): Promise<void>;
  /** Run a statement on the table, which it knows as `tasks`. */
  change(set: string, ...values: string[]): Promise<void>;
}

/** Describe tests over the real table, which is empty before each. */
export function withRevisions(name: string, tests: (stored: () => StoredRevisions) => void) {
  withPostgres(name, url => {
    let pool: ReturnType<typeof openPool>;
    beforeAll(async () => {
      pool = openPool(url());
      await applySchema(pool);
    });
    afterAll(() => pool.end());
    beforeEach(async () => {
      await pool.query("TRUNCATE quasit_task_revisions");
    });
    tests(() => ({
      store: postgresTaskRevisionStore(pool),
      async rows() {
        const { rows } = await pool.query<{ revision: string }>("SELECT revision FROM quasit_task_revisions");
        return rows.map(({ revision }) => revision).sort();
      },
      async delete(revision) {
        await pool.query("DELETE FROM quasit_task_revisions WHERE revision = $1", [revision]);
      },
      async change(set, ...values) {
        await pool.query(`UPDATE quasit_task_revisions AS tasks SET ${set}`, values);
      },
    }));
  });
}

const open = "{ type: object }";

/** A TypeScript task that calls each of `targets` in turn and answers with what they answered and `says`. */
export function calling(name: string, says: string, targets: readonly string[] = []) {
  const aliases = targets.map((target, index) => binding(`tool${String(index)}`, target)).join("");
  const calls = targets.map((_, index) => `await tools.tool${String(index)}(input)`).join(", ");
  return {
    [`tasks/${name}/task.yaml`]: manifest(open, open, aliases),
    [`tasks/${name}/task.ts`]: `export default async (input: object, { tools }: any) => ({ says: ${JSON.stringify(says)}, of: [${calls}] });\n`,
  };
}

/** What `jobs/root` reaches, nearest first: a task, one that this one calls, and two that call each other. */
export const reachable = ["jobs/root", "jobs/step", "jobs/ping", "jobs/deep", "jobs/pong"];
export const graph = {
  ...calling("jobs/root", "root", ["jobs/step", "jobs/ping", "kv/get"]),
  ...calling("jobs/step", "step", ["jobs/deep"]),
  ...calling("jobs/deep", "deep"),
  ...calling("jobs/ping", "ping", ["jobs/pong"]),
  ...calling("jobs/pong", "pong", ["jobs/ping"]),
  ...calling("jobs/other", "other", ["jobs/deep"]),
};

export const catalogAt = async (root: string, commit: string) =>
  gitCatalog(taskFormats, await gitRepository(root), commit);

/** The server's own tools and policy, without a connection unless `given` has some. */
export const admissionHost = (
  catalog: AdmissionHost["catalog"],
  revisions: TaskRevisionStore,
  given: Partial<AdmissionHost> = {},
): AdmissionHost => ({
  catalog,
  revisions,
  tools: [...leaseTools(inMemoryLeaseStore()), ...keyValueTools(inMemoryKeyValueStore())],
  policy: toolPolicy,
  connections: { identity: () => null },
  ...given,
});

/** Admit a run of `jobs/root` from a repository of its own that holds `files`. */
export async function admitting(
  files: Record<string, string>,
  store: TaskRevisionStore,
  given: Partial<Parameters<typeof admitRun>[1]> = {},
  own: Partial<AdmissionHost> = {},
) {
  const { root, head } = await repository(files);
  return admitRun(admissionHost(await catalogAt(root, head), store, own), { task: "jobs/root", input: {}, ...given });
}

/** Admit a run of `task` once `jobs/root` and the `jobs/step` it calls are as `change` makes them, as no file can. */
export async function admittingChanged(
  change: (task: TaskRevision) => TaskRevision,
  store: TaskRevisionStore,
  task = "jobs/root",
) {
  const files = { ...calling("jobs/root", "root", ["jobs/step"]), ...calling("jobs/step", "step") };
  const { root, head } = await repository(files);
  const catalog = await catalogAt(root, head);
  const loaded = await catalog.snapshot();
  const tasks = new Map([...loaded.tasks.values()].map(change).map(changed => [changed.manifest.name, changed]));
  const changedCatalog = { ...catalog, snapshot: () => Promise.resolve({ ...loaded, tasks }) };
  return admitRun(admissionHost(changedCatalog, store), { task, input: {} });
}

/** The snapshot's tasks of these names. */
export const only = ({ tasks }: TaskSnapshot, names: readonly string[]) =>
  new Map<string, TaskRevision>([...tasks].filter(([name]) => names.includes(name)));

/** What an envelope says of the snapshot's tasks of these names, in the order of the names. */
export const pinsOf = ({ tasks }: TaskSnapshot, names: readonly string[]) =>
  names.map(name => {
    const task = tasks.get(name);
    return { revision: task?.revision ?? `no ${name}`, digest: digestOf(JSON.stringify(task)) };
  });

/** In the order in which `rows` answers them. */
export const revisionsOf = (pins: readonly TaskPin[]) => pins.map(({ revision }) => revision).sort();
