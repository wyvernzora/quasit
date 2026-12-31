import type { Queryable } from "../../../src/store/queryable.js";
import {
  type CoordinatorOptions,
  PreparationCoordinator,
  type SelectionResult,
} from "../../../src/saved/prepare/attempt/coordinator.js";
import type { PreparationOutcome, PreparationRequest } from "../../../src/saved/prepare/outcome.js";
import { encodeProduct, maxProductBytes } from "../../../src/saved/prepare/product.js";
import { decodeTask } from "../../../src/saved/save/authored.js";
import type { Saving } from "../../../src/saved/save/selection.js";
import { pendingCheck } from "../../../src/store/saved/draft/check.js";
import { applyProductsSchema } from "../../../src/store/saved/products/schema.js";
import type { decisions } from "../durable/decisions.js";
import { savedWorkspace } from "../durable/saves.js";

import { id } from "./saving.js";

type Outcome = PreparationOutcome | { readonly state: "busy" };
type Session = Awaited<ReturnType<typeof savedWorkspace>>["session"];

/** What the database's clock says until a test sets it, in epoch milliseconds. */
export const start = 1_700_000_000_000;

/** The source as it was written, as the product. `source` stands in for it. */
export function productOf({ abi, driver, authored }: PreparationRequest, source = decodeTask(authored).source) {
  const artifact = { version: 1, payload: { source } };
  return { state: "prepared", ...encodeProduct({ abi, driver, options: {}, artifact }, maxProductBytes) } as const;
}

/** A runner that keeps every request until the test answers it. */
export function heldRunner() {
  const requests: PreparationRequest[] = [];
  const calls: ReturnType<typeof callAt>[] = [];
  const callAt = () => {
    const answer = Promise.withResolvers<Outcome>();
    // A crash can be set before there is a request.
    answer.promise.catch(() => undefined);
    return { begun: Promise.withResolvers<PreparationRequest>(), answer };
  };
  const call = (index: number) => (calls[index] ??= callAt());
  return {
    requests,
    prepare: (request: PreparationRequest) => {
      const { begun, answer } = call(requests.push(request) - 1);
      begun.resolve(request);
      return answer.promise;
    },
    /** Resolves once so many requests have come before this one and it has too. */
    begun: (index: number) => call(index).begun.promise,
    answer: (index: number, outcome: Outcome) => {
      call(index).answer.resolve(outcome);
    },
    crash: (index: number) => {
      call(index).answer.reject(new Error("The runner crashed"));
    },
  };
}

/** A runner that answers at once, and what it was asked for. */
export function runner(answer: (request: PreparationRequest) => Outcome = productOf) {
  const requests: PreparationRequest[] = [];
  const prepare = (request: PreparationRequest) => {
    requests.push(request);
    return Promise.resolve(answer(request));
  };
  return { requests, prepare };
}

/** The result of the only task that was asked for. */
export function onlyResult(selection: SelectionResult) {
  if (selection.state !== "selected" || selection.members.length !== 1) {
    throw new Error("Not one task: " + JSON.stringify(selection));
  }
  return selection.members[0]?.result;
}

/** An installation with the tables of the preparation, on a clock of its own that hides the one of Postgres. */
export async function preparationWorkspace(url: string, opening: Pick<ReturnType<typeof decisions>, "openStores">) {
  const workspace = await savedWorkspace(url, opening);
  const { pool } = workspace;
  await applyProductsSchema(pool);
  await pool.query(`CREATE TABLE test_clock (ms double precision NOT NULL);
    INSERT INTO test_clock VALUES (${String(start)});
    CREATE FUNCTION clock_timestamp() RETURNS timestamptz LANGUAGE sql
    AS $$ SELECT timestamptz 'epoch' + ms * interval '1 millisecond' FROM test_clock $$`);
  // Postgres looks in its own schema first unless the path names it.
  const onTestClock = (session: Session) =>
    session.query("SELECT set_config('search_path', current_schema() || ', pg_catalog', false)");
  await onTestClock(workspace.session);
  let serving = workspace.stores;

  const coordinator = (
    prepare: CoordinatorOptions["prepare"],
    { saving = workspace.saving, ...options }: Partial<CoordinatorOptions> & { readonly saving?: Saving } = {},
  ) => new PreparationCoordinator({ decide: saving.decide, reads: saving.reads, prepare, ...options });

  return {
    ...workspace,
    coordinator,
    setClock: (ms: number) => pool.query("UPDATE test_clock SET ms = $1", [start + ms]),
    /** The next server's stores, once the lock is released. */
    restart: async () => {
      await serving.close();
      const next = await workspace.takeOver();
      serving = next.stores;
      await onTestClock(next.session);
      return next;
    },
    /** What the newest draft waits to have checked. */
    pending: async (...taskIds: readonly (string | undefined)[]) => {
      const check = await pendingCheck(pool);
      if (!check) {
        throw new Error("No check is asked for");
      }
      return { snapshotId: check.snapshotId, tasks: taskIds.map(taskId => id(taskId ?? "")) };
    },
    outcomes: () =>
      rowsOf(pool, "SELECT version_id AS version, abi, product_digest AS digest FROM quasit_task_outcome"),
    attempts: () =>
      rowsOf(
        pool,
        `SELECT attempt_id IS NOT NULL AS claimed, expires_at::float8 - ${String(start)} AS until, failures, reason,
          retry_at::float8 - ${String(start)} AS retry FROM quasit_task_attempt ORDER BY version_id`,
      ),
  };
}

const rowsOf = async (db: Queryable, sql: string) => (await db.query(sql)).rows;

/** The statements of decisions go through `query`, which gets the real one. */
export const throughDecisions = (
  saving: Saving,
  query: (send: Queryable["query"], ...sent: Parameters<Queryable["query"]>) => ReturnType<Queryable["query"]>,
): Saving => ({
  ...saving,
  decide: work =>
    saving.decide(scope => {
      const db: Queryable = { query: (text, values) => query((...sent) => scope.db.query(...sent), text, values) };
      return work({ ...scope, db });
    }),
});
