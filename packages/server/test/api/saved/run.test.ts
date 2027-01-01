import { expect, it } from "vitest";

import { readSavedRun } from "@quasit/api/internal";

import type { ConversationRule } from "../../../dist/durable/history/tree/read.js";
import type { SavedServices } from "../../../src/api/saved/services.js";
import { classifiedWorld } from "../../support/durable/classified.js";
import { type CraftedStep, saveSteps } from "../../support/durable/crafted.js";
import { decisions } from "../../support/durable/decisions.js";
import { at, conversation, payload, telling, unanswered, used } from "../../support/durable/telling.js";
import { treesOf } from "../../support/durable/tree-reading.js";
import { apiWorkspace, noRuns, refusalOf } from "../../support/saved/api.js";
import { withPostgres } from "../../support/store/database.js";

const missing = { status: 404, code: "not_found" };

withPostgres("one run of saved tasks", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** The run `one` with this status and these steps, and what its readers are told of it. */
  async function saved(status: string, steps: Readonly<Record<number, CraftedStep>>) {
    const world = await classifiedWorld();
    await world.storeAll({ one: { at, status, attributes: { task: "root" }, completedAt: at + 1 } });
    await saveSteps(world.database, "one", steps);
    const { viaOf } = await apiWorkspace(url(), opening);
    const viaWith = async (others: Partial<SavedServices> = {}, rule?: ConversationRule) => {
      const read = await treesOf(world.database, rule);
      return { via: await viaOf({ runs: { ...noRuns, read }, ...others }) };
    };
    return { ...world, viaWith };
  }

  it("is told with its calls and its turns, and without a conversation that may not be shown", async () => {
    const { viaWith } = await saved("SUCCESS", telling);
    const told = await readSavedRun("one", await viaWith());
    const asked = { type: "toolCall", id: conversation, name: "look", arguments: {} };
    const messages = [
      { at, message: { role: "user", text: conversation } },
      { at, message: { role: "assistant", stopReason: "toolUse", content: [asked] } },
    ];
    const root = { path: "0", name: "root", status: "succeeded", input: { note: payload } };
    const turn = { kind: "turn", index: 0, attempt: 0, at };
    const nested = { kind: "invocation", path: "0/1", status: "failed", error: "tool", errorText: payload };
    const children = [{ ...turn, messages }, nested];
    expect(told).toMatchObject({
      run: { runId: "one", status: "succeeded", rawStatus: "SUCCESS", createdAt: at, completedAt: at + 1 },
      tree: { usage: used, calls: [{ ...root, output: { note: payload }, children }] },
      incomplete: [],
    });
    const hidden = await readSavedRun("one", await viaWith({}, { atAdmission: true, now: () => false }));
    expect(hidden.tree.calls[0]?.children[0]).toEqual(turn);
    expect(JSON.stringify(hidden)).not.toContain(conversation);
    expect(JSON.stringify(hidden)).toContain(payload);
  });

  it("is told while it goes on, and not once something of it is damaged", async () => {
    // A task can give a tool what its contract refuses.
    const call = { ...unanswered[3], body: { ...unanswered[3].body, input: "no object" } };
    const { viaWith, pool } = await saved("PENDING", { ...unanswered, 3: call });
    const options = await viaWith();
    expect(await readSavedRun("one", options)).toMatchObject({
      ...{ run: { status: "running" }, incomplete: ["active"] },
      tree: {
        calls: [{ status: "unfinished", children: [{ path: "0/0", status: "unfinished", input: "no object" }] }],
      },
    });
    // Sealed for another place.
    await pool.query(
      `UPDATE dbos.operation_outputs SET output = (SELECT output FROM dbos.operation_outputs WHERE function_id = 0)
       WHERE function_id = 1`,
    );
    expect(await refusalOf(readSavedRun("one", options))).toEqual({
      ...{ status: 500, code: "internal", reason: "damaged_run" },
    });
  });

  it("is told as one that never was to who may not see it, also when the right is lost meanwhile", async () => {
    const { viaWith } = await saved("SUCCESS", telling);
    expect(await refusalOf(readSavedRun("two", await viaWith()))).toEqual(missing);
    for (const allowed of [0, 1]) {
      const asked: string[] = [];
      const mayReadRun: SavedServices["mayReadRun"] = (_session, _principal, runId) =>
        Promise.resolve(asked.push(runId) <= allowed);
      expect(await refusalOf(readSavedRun("one", await viaWith({ mayReadRun })))).toEqual(missing);
      expect(asked).toEqual(["one", "one"]);
    }
  });
});
