import { expect, it } from "vitest";

import { acquirePin, applyPinSchema, readPin, releasePin } from "../../../src/store/saved/validation/pins.js";
import type { ObjectId } from "../../../src/saved/identity/ids.js";
import { decisions } from "../../support/durable/decisions.js";
import { completed, createTask, principal, savedWorkspace } from "../../support/durable/saves.js";
import { withPostgres } from "../../support/store/database.js";

withPostgres("a pinned selection", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("keeps the snapshot that was asked for when a save moves the draft to another", async () => {
    const { pool, save, saving, seen } = await savedWorkspace(url(), opening);
    await applyPinSchema(pool);
    const { result } = completed(await save({ edits: [createTask("greet")] }));
    const scope = { kind: "test", root: String(result.tasks[0]?.taskId) as ObjectId } as const;
    const pin = { request: { snapshotId: result.draftId, contextId: "x1", scope }, actor: principal };
    const acquired = await saving.decide(({ db }) => acquirePin(db, pin, 3_600_000));
    const pinId = acquired.status === "pinned" ? acquired.pinId : "";
    const later = completed(await save({ edits: [createTask("shout")] }));
    expect(later.heads.draftId).not.toBe(result.draftId);
    expect(await seen()).toMatchObject({ draftSeq: "2" });

    const collect = () => pool.query("DELETE FROM quasit_snapshot WHERE id = $1", [result.draftId]);
    await expect(collect()).rejects.toMatchObject({ code: "23503", table: "quasit_selection_pin" });
    expect(await readPin(pool, pinId)).toEqual(pin);
    // Nothing but the pin held it.
    await releasePin(pool, pinId);
    expect(await collect()).toMatchObject({ rowCount: 1 });
  });
});
