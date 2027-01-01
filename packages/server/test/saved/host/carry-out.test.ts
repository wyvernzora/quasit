import { setTimeout } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import type { Queryable } from "../../../dist/store/queryable.js";
import { decisions } from "../../support/durable/decisions.js";
import { completed } from "../../support/durable/saves.js";
import { token } from "../../support/saved/operations.js";
import {
  carryingOut,
  input,
  queued,
  runningWorkspace,
  type RunningWorkspace,
  startOf,
} from "../../support/saved/run-host.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

/** Change the draft, the live code, every name and the settings, but no access. */
async function changeAll(workspace: RunningWorkspace) {
  const { connection, installing, offer, mailId, proven, publish, save, taskOf, versionOf } = workspace;
  const original = (name: string) => ({ taskId: taskOf(name), versionId: versionOf(name) });
  const edits = [
    { op: "editTask", taskId: taskOf("copy"), source: "export default () => ({ other: true });\n" },
    { op: "renameTask", taskId: taskOf("copy"), name: "duplicate" },
    { op: "renameTask", taskId: taskOf("errand"), name: "chore" },
  ];
  const auth = { header: "authorization", secret: "other", account: "the team" };
  await installing({ ...connection, name: "post", auth }, { ...token, name: "other", value: "renamed value" });
  offer(mailId, "post");
  const { result } = completed(await save({ versions: [original("copy"), original("errand")], edits }));
  await publish(await proven(undefined, result.draftId));
}

withPostgres("a run of saved tasks", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each([
    { after: "nothing was changed", change: () => Promise.resolve(), credential: "first value" },
    { after: "all but its access was changed", change: changeAll, credential: "renamed value" },
  ])("ends with the output of what it was admitted with after $after", async ({ change, credential }) => {
    const workspace = await runningWorkspace(url(), opening);
    const { keyValues, server } = workspace;
    const runId = await queued(workspace, startOf(workspace));
    await change(workspace);
    const { output, log } = await carryingOut(workspace);
    const kept = { found: true, value: { n: 1 } };
    await expect(output(runId)).resolves.toEqual({ child: input, sent: { got: input }, kept });
    expect(server.calls).toEqual([{ input, credential }]);
    await expect(keyValues.get("notes", "k")).resolves.toMatchObject({ value: { n: 1 } });
    expect(log).toEqual([]);
  });

  it("is read by itself, while another waits for that", async () => {
    const workspace = await runningWorkspace(url(), opening);
    const { pool } = workspace;
    const ids = [
      await queued(workspace, startOf(workspace, "single")),
      await queued(workspace, startOf(workspace, "single")),
    ];
    const reading = Promise.withResolvers<undefined>();
    const taken: unknown[] = [];
    const read: unknown[] = [];
    const db: Queryable = {
      query: async (text, values) => {
        const about = text.includes("quasit_run_interruption") ? taken : read;
        about.push(...(values ?? []).filter(value => ids.includes(String(value))));
        await (text.includes("quasit_run_admission") && reading.promise);
        return pool.query(text, values);
      },
    };
    const { output } = await carryingOut(workspace, { db });
    await vi.waitFor(() => {
      expect(new Set(taken)).toEqual(new Set(ids));
    });
    await setTimeout(200);
    expect(read).toHaveLength(1);
    reading.resolve(undefined);
    await expect(Promise.all(ids.map(output))).resolves.toEqual([{ done: true }, { done: true }]);
  });
});
