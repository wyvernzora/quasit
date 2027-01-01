import { randomUUID } from "node:crypto";

import { expect, it } from "vitest";

import { publishedCheck } from "../../../../src/store/saved/admitted/basis.js";
import { type ActivatedPair, activatedPair } from "../../../../src/store/saved/operations/live.js";
import { decisions } from "../../../support/durable/decisions.js";
import { createTask } from "../../../support/durable/saves.js";
import { completed, operatingWorkspace } from "../../../support/saved/operations.js";
import { withPostgres } from "../../../support/store/database.js";
import { insertReview } from "../../../support/store/reviews.js";

const server = { op: "setServer", captureConversation: false, maxSessions: null, failureTaskId: null } as const;

withPostgres("the check that an activation rests on", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** An installation that each of these makes something else live in, and answers what that selects. */
  async function activating() {
    const { pool, change, publishTasks } = await operatingWorkspace(url(), opening);
    const live = async () => {
      const { rows } = await pool.query("SELECT live_activation AS id FROM quasit_workspace");
      return activatedPair(pool, (rows as { id: string }[])[0]?.id ?? "");
    };
    return {
      pool,
      live,
      published: async (name: string) => {
        await publishTasks([createTask(name)]);
        return live();
      },
      /** By an operator, whose change is checked by itself. */
      changed: async (maxModelRequests: number) => {
        completed(await change([{ ...server, limits: { maxModelRequests } }]));
        return live();
      },
      rolledBack: async ({ snapshotId }: ActivatedPair) => {
        const id = randomUUID();
        const { settingsId } = await live();
        await pool.query("INSERT INTO quasit_validation VALUES ($1, $2, $3, 'full', '')", [id, snapshotId, settingsId]);
        await insertReview(pool, id, id, "rollback");
        await pool.query(
          `INSERT INTO quasit_activation
            (id, predecessor, snapshot_id, settings_id, validation_id, cause, actor, review_id, message)
          SELECT $1, max(seq), $2, $3, $1, 'rollback', 'someone', $1, '' FROM quasit_activation`,
          [id, snapshotId, settingsId],
        );
        await pool.query("UPDATE quasit_workspace SET live_activation = $1", [id]);
        return live();
      },
    };
  }

  it("is that of the last publication or rollback up to it, whatever became live later", async () => {
    const { pool, live, published, changed, rolledBack } = await activating();
    const started = await live();
    const first = await published("first");
    const changedOnce = await changed(1);
    const changedTwice = await changed(2);
    const second = await published("second");
    const changedLater = await changed(3);
    const back = await rolledBack(first);
    const changedLast = await changed(4);

    const { rows } = await pool.query("SELECT id, validation_id FROM quasit_activation");
    const ownChecks = new Map(
      (rows as { id: string; validation_id: string }[]).map(row => [row.id, row.validation_id]),
    );
    const expected: readonly (readonly [string, ActivatedPair, ActivatedPair | undefined])[] = [
      ["a publication", first, first],
      ["a change of the settings", changedOnce, first],
      ["another change", changedTwice, first],
      ["a later publication", second, second],
      ["a change after that", changedLater, second],
      ["a rollback", back, back],
      ["a change after the rollback", changedLast, back],
      ["what an installation starts with", started, undefined],
      ["settings of another activation", { ...changedOnce, settingsId: first.settingsId }, undefined],
      ["a snapshot of another activation", { ...changedOnce, snapshotId: second.snapshotId }, undefined],
    ];
    const found = await Promise.all(expected.map(async ([what, pair]) => [what, await publishedCheck(pool, pair)]));
    const checkOf = ({ activationId }: ActivatedPair) => ({ activationId, validationId: ownChecks.get(activationId) });
    expect(found).toEqual(expected.map(([what, , checked]) => [what, checked && checkOf(checked)]));
  });
});
