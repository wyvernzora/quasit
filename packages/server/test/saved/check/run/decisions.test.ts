import { randomUUID } from "node:crypto";

import { expect, it } from "vitest";

import { claimRun, finishRun, grantRead } from "../../../../src/saved/check/run/decisions.js";
import { memberContents, preparedRun } from "../../../../src/saved/check/run/subject.js";
import type { CheckContext } from "../../../../src/saved/check/context.js";
import { holdSelection, releaseSelection } from "../../../../src/saved/check/selection/decisions.js";
import { preparationAbis } from "../../../../src/saved/prepare/product.js";
import type { Queryable } from "../../../../src/store/queryable.js";
import { endAttempt } from "../../../../src/store/saved/validation/attempts.js";
import { decisions } from "../../../support/durable/decisions.js";
import { completed, createTask, createTasks } from "../../../support/durable/saves.js";
import { checkingWorkspace, type CheckingWorkspace, collected, selectionOf } from "../../../support/saved/checking.js";
import { withPostgres } from "../../../support/store/database.js";

const leaseMs = 120_000;

withPostgres("the attempts of a check", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** A review of the draft that one actor waits for. */
  async function reviewing() {
    const workspace = await checkingWorkspace(url(), opening);
    const { stores, rules, pool } = workspace;
    const edits = [createTask("a"), { op: "createCase", taskName: "a", name: "one", inputText: "{}" }];
    const { result } = completed(await workspace.save({ edits }));
    const held = await stores.decide(({ db }) => holdSelection(db, rules, selectionOf("ann", result.draftId)));
    if (held.state !== "held") {
      throw new Error(`Not held: ${held.state}`);
    }
    /** Another attempt at the same, made of what is stored now. */
    const attempt = async () => {
      const execution = { ...held.request, attemptId: randomUUID() };
      const granted = await stores.decide(({ db }) => grantRead(db, rules, execution));
      if (!granted) {
        throw new Error("Nobody waits for the check");
      }
      const { grant, rows } = granted;
      return preparedRun(execution, rows, await memberContents(pool, grant, rows));
    };
    return { workspace, held, attempt, version: String(result.tasks[0]?.versionId), snapshotId: result.draftId };
  }

  type Run = ReturnType<typeof preparedRun>;
  const claim = ({ stores, rules }: CheckingWorkspace, run: Run) => stores.decide(({ db }) => claimRun(db, rules, run));

  /** Finish the run, with a marker as what it found. Answers whether it counted, which the marker has to agree with. */
  async function finish({ stores, rules, pool }: CheckingWorkspace, run: Run) {
    await pool.query("CREATE TABLE IF NOT EXISTS found (id text)");
    const { attemptId } = run.subject;
    const write = async (db: Queryable) => {
      await db.query("INSERT INTO found VALUES ($1)", [attemptId]);
    };
    const count = async () => (await pool.query("SELECT FROM found")).rowCount ?? 0;
    const before = await count();
    const isStored = await stores.decide(({ db }) => finishRun(db, rules, run, write));
    expect(await count()).toBe(before + (isStored ? 1 : 0));
    return isStored;
  }

  it("hold what they are at until they end or run out, and one that was replaced finishes nothing", async () => {
    const { workspace, attempt } = await reviewing();
    const first = await attempt();
    const second = await attempt();
    expect(second.requestKey).toBe(first.requestKey);
    expect(await claim(workspace, first)).toMatchObject({ state: "claimed" });
    await workspace.setClock(leaseMs - 1);
    expect(await claim(workspace, second)).toEqual({ state: "busy" });
    await workspace.setClock(leaseMs);
    expect(await claim(workspace, second)).toMatchObject({ state: "claimed" });
    expect(await workspace.checkAttempts()).toMatchObject([{ attempt_id: second.subject.attemptId }]);
    expect(await finish(workspace, first)).toBe(false);
    expect(await finish(workspace, second)).toBe(true);
    expect(await finish(workspace, second)).toBe(false);
    expect(await workspace.checkAttempts()).toEqual([]);
  });

  it("finish nothing once they ran out, also if nobody took over and the clock goes back", async () => {
    const { workspace, attempt } = await reviewing();
    const run = await attempt();
    await claim(workspace, run);
    await workspace.setClock(leaseMs);
    expect(await finish(workspace, run)).toBe(false);
    await workspace.setClock(0);
    expect(await finish(workspace, run)).toBe(false);
  });

  it("hold no longer at the moment that they run out, also where the cleanup came just before", async () => {
    const { workspace, attempt } = await reviewing();
    const run = await attempt();
    await claim(workspace, run);
    const { attemptId, snapshotId } = run.subject;
    const end = () => workspace.stores.decide(({ db }) => endAttempt(db, { ...run, attemptId, snapshotId }));
    await workspace.setClock(leaseMs);
    expect(await end()).toBe(false);
    await workspace.setClock(leaseMs - 1);
    expect(await end()).toBe(true);
  });

  const generations = { policy: "1", permissions: "1", credentials: "1", builtins: "1" };
  const mail = { name: "mail", destination: "https://mail.example.test", contracts: "1" };

  it.each<[string, (context: CheckContext) => Partial<CheckContext>]>([
    ["policy", () => ({ generations: { ...generations, policy: "2" } })],
    ["permission", () => ({ generations: { ...generations, permissions: "2" } })],
    ["credential", () => ({ generations: { ...generations, credentials: "2" } })],
    ["built-in contract", () => ({ generations: { ...generations, builtins: "2" } })],
    ["settings version", ({ settings }) => ({ settings: { ...settings, id: "other" } })],
    ["settings content", ({ settings }) => ({ settings: { ...settings, digest: "other" } })],
    [
      "destination",
      ({ connections }) => ({
        connections: connections.map(one => ({ ...one, ...mail, destination: "https://other.example.test" })),
      }),
    ],
    [
      "contract generation",
      ({ connections }) => ({
        connections: connections.map(one => ({ ...one, ...mail, contracts: "2" })),
      }),
    ],
  ])("finish nothing after another %s came", async (_, change) => {
    const { workspace, attempt } = await reviewing();
    const run = await attempt();
    expect(await claim(workspace, run)).toMatchObject({ state: "claimed" });
    workspace.setContext(change(workspace.context()));
    expect(await finish(workspace, run)).toBe(false);
    expect(await workspace.checkAttempts()).toEqual([]);
    expect(await claim(workspace, await attempt())).toEqual({ state: "stale" });
  });

  it.each<[string, string]>([
    ["a member", "DELETE FROM quasit_snapshot_case"],
    ["the digest of the set", "UPDATE quasit_snapshot SET membership_digest = 'other'"],
    ["the content of a version", "UPDATE quasit_task_version SET authored_digest = 'other'"],
    [
      "a product",
      `INSERT INTO quasit_task_outcome (version_id, abi, authored_digest, product, product_digest)
      SELECT id, '${preparationAbis.typescript}', authored_digest, 'product', 'digest' FROM quasit_task_version`,
    ],
    ["what the attempt is of", "UPDATE quasit_check_attempt SET subject_digest = 'other'"],
  ])("finish nothing where %s is another by now", async (_, change) => {
    const { workspace, attempt } = await reviewing();
    const run = await attempt();
    expect(await claim(workspace, run)).toMatchObject({ state: "claimed" });
    await workspace.pool.query(change);
    expect(await finish(workspace, run)).toBe(false);
  });

  it("need someone who still waits, when they start and when they end", async () => {
    const { workspace, held, attempt } = await reviewing();
    const { stores, rules } = workspace;
    const run = await attempt();
    const next = await attempt();
    await claim(workspace, run);
    await stores.decide(({ db }) => releaseSelection(db, rules, held));
    expect(await finish(workspace, run)).toBe(false);
    expect(await claim(workspace, next)).toEqual({ state: "stale" });
    await expect(attempt()).rejects.toThrow("Nobody waits for the check");
  });

  it("keep their snapshot until they ran out", async () => {
    const { workspace, held, attempt, snapshotId } = await reviewing();
    const { stores, rules } = workspace;
    await claim(workspace, await attempt());
    await stores.decide(({ db }) => releaseSelection(db, rules, held));
    await createTasks(workspace, ["later"]);
    expect(await collected(workspace, snapshotId)).toBe(false);
    await workspace.setClock(leaseMs);
    expect(await collected(workspace, snapshotId)).toBe(true);
  });
});
