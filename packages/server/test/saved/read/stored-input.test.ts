import { DBOSJSON } from "@dbos-inc/dbos-sdk/internal/serialization";
import { expect, it, vi } from "vitest";

import { decisions } from "../../support/durable/decisions.js";
import { admittingWorkspace, source } from "../../support/saved/admitted-runs.js";
import { sealSelectors } from "../../support/saved/sealed-runs.js";
import { withPostgres } from "../../support/store/database.js";

// A process that loads the real formats can take seconds to start on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const damaged = (damage: string) => ({ state: "damaged", damage });

withPostgres("the source of a run whose stored input was changed", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is not shown for an input that is missing, malformed or of no application, and is once it is back", async () => {
    const workspace = await admittingWorkspace(url(), opening);
    const { id, sealed } = await workspace.admit(await workspace.testSelectors());
    await workspace.storeInput(id, null);
    expect(await workspace.source(id)).toEqual(damaged("missing_input"));
    // The library answers it as it is.
    await workspace.storeInput(id, "a private text");
    expect(await workspace.source(id)).toEqual(damaged("invalid_shape"));
    await workspace.storeInput(id, DBOSJSON.stringify([sealed]));
    expect(await workspace.source(id)).toMatchObject({ state: "proven", task: { written: { source } } });
    // The library's own filter lets it pass.
    const unnamed = "UPDATE dbos.workflow_status SET application_name = NULL WHERE workflow_uuid = $1";
    await workspace.pool.query(unnamed, [id]);
    expect(await workspace.source(id)).toEqual(damaged("wrong_scope"));
  });

  it("refuses the input that an earlier run of the same ID left behind", async () => {
    const workspace = await admittingWorkspace(url(), opening);
    const selectors = await workspace.testSelectors();
    const { id, sealed } = await workspace.admit(selectors);
    await workspace.pool.query("DELETE FROM dbos.workflow_status WHERE workflow_uuid = $1", [id]);
    await workspace.pool.query("DELETE FROM quasit_run_admission WHERE run_id = $1", [id]);
    // The library says nothing of the input that is there, and keeps it.
    const resealed = await sealSelectors(id, selectors);
    expect(resealed).not.toBe(sealed);
    await workspace.admit(selectors, { id, sealed: resealed });
    const { rows } = await workspace.pool.query("SELECT inputs FROM dbos.workflow_input WHERE workflow_uuid = $1", [
      id,
    ]);
    expect(rows).toEqual([{ inputs: expect.stringContaining(JSON.stringify(sealed).slice(0, 40)) as string }]);
    expect(await workspace.source(id)).toEqual(damaged("digest_mismatch"));
  });
});
