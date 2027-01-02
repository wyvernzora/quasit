import { expect, it } from "vitest";

import {
  type AuthorityMove,
  lockGenerations,
  type Moves,
  type AutomationMove,
} from "../../../../src/store/saved/operations/generations.js";
import { applySavedTables } from "../../../../src/store/saved/tables.js";
import { withPostgres } from "../../../support/store/database.js";
import { inTransaction, savedTables } from "../fixture.js";

const automation = (given: Partial<AutomationMove> = {}): AutomationMove => ({
  automationId: "w1",
  ...{ isNew: false, action: false, timer: false, retired: false },
  ...given,
});
const connection = (given: Partial<AuthorityMove> = {}): AuthorityMove => ({
  ...{ kind: "connection", subjectId: "c1", isNew: false, revoked: false },
  ...given,
});

async function operated(url: string) {
  const { session, observer } = await savedTables(url);
  await applySavedTables(session);
  return {
    session,
    move: (moves: Partial<Moves>, at = 1000.5) =>
      inTransaction(session, async () => {
        const locked = await lockGenerations(session, { automations: [], authorities: [], secrets: [], ...moves });
        await locked.advance(at);
      }),
    rows: async (table: string) => (await observer.query(`SELECT * FROM ${table} ORDER BY 1, 2`)).rows as unknown[],
  };
}

withPostgres("the counters of what an operator changed", url => {
  it("count a revocation and what is granted after it, and a secret over its deletion", async () => {
    const { move, rows } = await operated(url());
    const grant = connection({ kind: "grant", subjectId: '["c1","send"]' });
    await move({
      authorities: [connection({ isNew: true }), { ...grant, isNew: true }],
      secrets: [{ name: "token", deleted: false }],
    });
    await move({ authorities: [{ ...grant, revoked: true }], secrets: [{ name: "token", deleted: true }] });
    expect(await rows("quasit_authority")).toEqual([
      { kind: "connection", subject_id: "c1", generation: "1", revoked: false },
      { kind: "grant", subject_id: '["c1","send"]', generation: "2", revoked: true },
    ]);
    expect(await rows("quasit_secret_generation")).toEqual([{ name: "token", generation: "2", deleted: true }]);
    await move({ authorities: [{ ...grant, isNew: true }], secrets: [{ name: "token", deleted: false }] });
    expect((await rows("quasit_authority"))[1]).toMatchObject({ generation: "3", revoked: false });
    expect(await rows("quasit_secret_generation")).toEqual([{ name: "token", generation: "3", deleted: false }]);
  });

  it("do not start again at 1 for something whose count is gone", async () => {
    const { move, rows } = await operated(url());
    for (const moves of [{ automations: [automation({ action: true })] }, { authorities: [connection()] }]) {
      await expect(move(moves)).rejects.toThrow("A count of what an operator changed is missing");
    }
    expect(await rows("quasit_workflow_guard")).toEqual([]);
    expect(await rows("quasit_authority")).toEqual([]);
  });
});
