import { onTestFinished, vi } from "vitest";

import { removeExpiredAttempts } from "../../../src/store/saved/validation/attempts.js";
import { readFeedback } from "../../../src/store/saved/validation/feedback.js";
import { removeExpiredPins } from "../../../src/store/saved/validation/pins.js";
import { pendingCheck } from "../../../src/store/saved/draft/check.js";
import { emptySettingsDigest } from "../../../src/saved/activate/settings/form.js";
import { type CheckContext, contextIdOf } from "../../../src/saved/check/context.js";
import type { CheckRules } from "../../../src/saved/check/rules.js";
import type { CheckSelection } from "../../../src/saved/check/selection/decisions.js";
import type { ObjectId } from "../../../src/saved/identity/ids.js";
import { type decisions, processOf } from "../durable/decisions.js";

import { preparationWorkspace } from "./preparations.js";

/** An installation whose saves and checks go by one context, which a test can change, as it can who may check. */
export async function checkingWorkspace(url: string, opening: Pick<ReturnType<typeof decisions>, "openStores">) {
  const workspace = await preparationWorkspace(url, opening);
  const { pool, present } = workspace;
  const rowsOf = async (sql: string) => (await pool.query(sql)).rows as Record<string, unknown>[];
  const [live] = await rowsOf("SELECT settings_id, validation_id FROM quasit_activation");
  const bootstrapValidation = String(live?.validation_id);
  let context: CheckContext = {
    settings: { id: String(live?.settings_id), digest: emptySettingsDigest },
    generations: { policy: "1", permissions: "1", credentials: "1", builtins: "1" },
    builtins: [],
    connections: [{ id: "c1" as ObjectId, destination: "https://mail.example.test", contracts: "1" }],
  };
  const setContext = (changed: Partial<CheckContext>) => {
    context = { ...context, ...changed };
    present.context = { contextId: contextIdOf(context) };
    present.installed = {
      builtins: context.builtins,
      connections: context.connections.map(({ id }) => ({ id, name: id === "c1" ? "mail" : id })),
    };
  };
  setContext({});
  const allowed = new Set(["ann", "ben"]);
  const rules: CheckRules = {
    mayCheck: (_, actor) => Promise.resolve(allowed.has(actor)),
    contextOf: () => Promise.resolve(context),
  };

  /** Resolves once the session waits for a lock that another one has. */
  const isBlocked = (pid: number) =>
    vi.waitFor(async () => {
      const { rows } = await pool.query("SELECT cardinality(pg_blocking_pids($1)) > 0 AS blocked", [pid]);
      if (!(rows as { blocked: boolean }[])[0]?.blocked) {
        throw new Error("The session waits for no lock");
      }
    }, 15_000);
  const serverProcess = await processOf(workspace.session);

  return {
    ...workspace,
    rules,
    context: () => context,
    setContext,
    allowed,
    bootstrapValidation,
    rowsOf,
    pins: () => rowsOf("SELECT * FROM quasit_selection_pin ORDER BY actor"),
    checkAttempts: () => rowsOf("SELECT * FROM quasit_check_attempt"),
    pendingCheck: () => pendingCheck(pool),
    feedback: () => readFeedback(pool),
    /** What checks have proven, without the empty one that the installation started with. */
    evidence: async () =>
      (await rowsOf("SELECT * FROM quasit_validation")).filter(({ id }) => id !== bootstrapValidation),
    /** A session on the clock of the test that deletes snapshots, once it holds the workspace. */
    collector: async () => {
      const client = await pool.connect();
      onTestFinished(() => {
        client.release(true);
      });
      const ownProcess = await processOf(client);
      await client.query("SELECT set_config('search_path', current_schema() || ', pg_catalog', false); BEGIN");
      return {
        session: client,
        lock: async () => {
          await client.query("SELECT FROM quasit_workspace FOR UPDATE");
          await removeExpiredPins(client);
          await removeExpiredAttempts(client);
        },
        /** Answers whether it was deleted, and false where something still holds it. */
        collect: (snapshotId: string) =>
          client.query("DELETE FROM quasit_snapshot WHERE id = $1", [snapshotId]).then(
            ({ rowCount }) => rowCount === 1,
            () => false,
          ),
        isWaiting: () => isBlocked(ownProcess),
        /** Whether the server that the workspace opened with waits for this session. */
        isWaitedFor: () => isBlocked(serverProcess),
        end: () => client.query("COMMIT"),
      };
    },
  };
}

export type CheckingWorkspace = Awaited<ReturnType<typeof checkingWorkspace>>;

/** Lock and collect in one go. */
export async function collected({ collector }: Pick<CheckingWorkspace, "collector">, snapshotId: string) {
  const session = await collector();
  await session.lock();
  const isGone = await session.collect(snapshotId);
  await session.end();
  return isGone;
}

type AskedScope = CheckSelection["scope"];

/** A test of the task that may do nothing and is given no answers, or this. */
export const askedTest = (root: ObjectId, asked: Partial<Extract<AskedScope, { kind: "test" }>> = {}): AskedScope => ({
  ...{ kind: "test", root, may: { live: [], modelGrants: [] }, given: { input: {}, answers: [] } },
  ...asked,
});

export const selectionOf = (actor: string, snapshotId: string, scope: AskedScope = { kind: "review" }) => ({
  actor,
  snapshotId,
  scope,
});
