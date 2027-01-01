import { expect, it, vi } from "vitest";

import { typescriptTask } from "@quasit/driver-typescript";

import { decodeTask, encodeTask, taskDigest } from "../../../dist/saved/save/authored.js";
import { decisions } from "../../support/durable/decisions.js";
import { admittingWorkspace, source } from "../../support/saved/admitted-runs.js";
import { withPostgres } from "../../support/store/database.js";

// A process that loads the real formats can take seconds to start on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

withPostgres("the source of a saved run", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is what was tested, also once the name is gone, and no source that only compiles to the same", async () => {
    const workspace = await admittingWorkspace(url(), opening);
    const { pool, root, versionOf } = workspace;
    const { id: runId } = await workspace.admit(await workspace.testSelectors());
    const original = { taskId: root, versionId: versionOf("root") };
    await workspace.server.save({ versions: [original], edits: [{ op: "renameTask", taskId: root, name: "renamed" }] });
    expect(await workspace.source(runId)).toMatchObject({
      state: "proven",
      task: { selected: { name: "root" }, written: { name: "root", source } },
      case: { written: { name: "one", inputText: '{"asked":1}' } },
    });

    const changed = source.replace("As it was tested", "As it never was");
    const compiled = [source, changed].map(text => typescriptTask.prepare({})(text));
    expect(compiled[0]).toEqual(compiled[1]);
    const { rows } = await pool.query("SELECT authored FROM quasit_task_version WHERE id = $1", [versionOf("root")]);
    const written = decodeTask((rows as { authored: Uint8Array }[])[0]?.authored ?? new Uint8Array());
    const substitute = { ...written, source: changed };
    const substituted = [versionOf("root"), encodeTask(substitute)];
    await pool.query("UPDATE quasit_task_version SET authored = $2 WHERE id = $1", substituted);
    const answer = await workspace.source(runId);
    expect(JSON.stringify(answer)).not.toContain("never was");
    expect(answer).toEqual({ state: "damaged", damage: "damaged_record" });

    // Also if each digest beside it is made to fit.
    for (const [table, key] of Object.entries({ quasit_task_version: "id", quasit_task_outcome: "version_id" })) {
      const fitting = [versionOf("root"), taskDigest(substitute)];
      await pool.query(`UPDATE ${table} SET authored_digest = $2 WHERE ${key} = $1`, fitting);
    }
    expect(await workspace.source(runId)).toEqual({ state: "damaged", damage: "damaged_record" });
  });
});
