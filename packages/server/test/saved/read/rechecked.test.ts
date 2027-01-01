import { expect, it, vi } from "vitest";

import type { RunSelectors } from "../../../src/durable/admission/selectors.js";
import { preparationAbis } from "../../../src/saved/prepare/product.js";
import { provenRun } from "../../../src/saved/read/proof.js";
import { recheckLive } from "../../../src/saved/recheck/accept.js";
import { reviewEvidence } from "../../../src/saved/review/standing.js";
import { decisions } from "../../support/durable/decisions.js";
import { staying } from "../../support/saved/checks.js";
import { raiseAbis, recheckWorkspace } from "../../support/saved/rechecking.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

withPostgres("the proof of a run that was admitted by another check than its publication's", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("rests on that very check, whatever the server prepares tasks for by now", async () => {
    const workspace = await recheckWorkspace(url(), opening);
    const { reads, first, makeLive, admitted, admission, aloneId } = workspace;
    const admittedAnew = async () => {
      expect(await recheckLive(workspace.recheckingOn(), staying())).toMatchObject({ state: "accepted" });
      return admitted();
    };
    const proofOf = (selectors: RunSelectors) =>
      provenRun(reads, selectors).then(
        ({ tasks }) => tasks.length,
        (error: unknown) => String(error),
      );

    const { typescript } = preparationAbis;
    const original = await admitted();
    raiseAbis({ typescript: "typescript-later" });
    const raised = await admittedAnew();
    raiseAbis({ inference: "inference-later" });
    await workspace.prepareLive();
    // No check is of both drivers now, but one still is of all that this task reaches.
    expect(await admitted(aloneId)).toMatchObject({ validation: raised.validation });
    const raisedTwice = await admittedAnew();
    // Each of the two products has a check now, but none is of both.
    raiseAbis({ typescript });
    expect(await admission()).toEqual(["not_checked", "not_checked"]);
    raiseAbis({ typescript: "typescript-later" });

    await workspace.edit({ op: "editTask", taskId: aloneId, source: "export default () => 2;\n" });
    await makeLive();
    await makeLive({ operation: "rollback", targetId: first.activationId });
    const rolledBack = await admitted();
    raiseAbis({ typescript: "typescript-last" });
    const raisedAfter = await admittedAnew();

    const runs = [original, raised, raisedTwice, rolledBack, raisedAfter];
    expect(new Set(runs.map(({ snapshot }) => snapshot.id))).toEqual(new Set([first.snapshotId]));
    const proofs = runs.map(run => runs.map(({ validation }) => proofOf({ ...run, validation })));
    const tasks = "RunRefusal: selection_mismatch: tasks";
    const validation = "RunRefusal: selection_mismatch: validation";
    expect(await Promise.all(proofs.map(row => Promise.all(row)))).toEqual([
      [2, tasks, tasks, validation, validation],
      [tasks, 2, tasks, validation, validation],
      [tasks, tasks, 2, validation, validation],
      [validation, validation, validation, 2, tasks],
      [validation, validation, validation, tasks, 2],
    ]);

    // Of the very products that the last run has.
    const { checks, actor } = workspace.recheckingOn();
    const checked = await checks.check({ actor, snapshotId: first.snapshotId, scope: { kind: "review" } }, staying());
    const id = checked.state === "checked" ? (checked.validation?.validationId ?? "") : "";
    const { checksum } = await reviewEvidence({ reads }, first, id);
    expect(await proofOf({ ...raisedAfter, validation: { id, checksum } })).toBe(validation);

    await workspace.rowsOf("UPDATE quasit_abi_recheck SET products_digest = sha256(products_digest)");
    expect(await proofOf(raised)).toBe("RunRefusal: damaged_record");
    await expect(admitted()).rejects.toThrow("not of the products");
  });
});
