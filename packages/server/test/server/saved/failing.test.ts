import { expect, it, vi } from "vitest";

import type { SavedServerConfig } from "../../../dist/server/saved/config.js";
import { openSavedServer } from "../../../dist/server/saved/open.js";
import { openPostgres } from "../../../dist/store/open/postgres.js";
import { createTask } from "../../support/durable/saves.js";
import { sessions } from "../../support/durable/sessions.js";
import { fakeKey } from "../../support/fake-key.js";
import { saved } from "../../support/saved/commands.js";
import { configured, endLockSession, openedServer, ownDatabase, quietInference } from "../../support/server/saved.js";

vi.setConfig({ testTimeout: 60_000 });

const unusable: Partial<SavedServerConfig>[] = [
  { receiptKey: fakeKey(7).subarray(1) },
  { secretKey: fakeKey(9).subarray(1) },
  { runKeys: { current: "other", keys: { fake: fakeKey(1) } } },
  { log: undefined },
  { graceMs: NaN },
];

it("refuses what it cannot work with before it opens anything", async () => {
  const { url, db, database } = await ownDatabase();
  for (const given of unusable) {
    await expect(openSavedServer(configured(url, given).config)).rejects.toThrow(/key|log|grace/);
  }
  expect((await db.query("SELECT FROM pg_tables WHERE tablename = 'quasit_workspace'")).rowCount).toBe(0);
  expect(await sessions(database)).toBe(0);
});

/** What fails at which depth of an opening, by what is done to the database. */
const failing = [
  { depth: "the lock, which another server has", message: "Another server is using the database" },
  {
    depth: "the installation, whose head is gone",
    sql: "DELETE FROM quasit_workspace",
    message: "it has records and no head",
  },
  {
    depth: "what is live, whose settings are damaged",
    sql: "UPDATE quasit_settings_version SET policy = 'damaged'",
    message: "Saved settings cannot be read",
  },
  {
    depth: "the runs, after the checks have begun",
    sql: "ALTER TABLE quasit_durable_launches RENAME COLUMN began_at TO other",
    message: /began_at/,
  },
];

it.each(failing)("leaves nothing open when it fails at $depth", async ({ sql, message }) => {
  const { url, db, database } = await ownDatabase();
  const first = await openedServer(url);
  // Its check is left to the next opening, which has a process for it then.
  await saved(first.via, [createTask("plain", "export default () => ({});\n")]);
  await first.server.close();
  const other = sql ? undefined : await openPostgres(url);
  await (sql && db.query(sql));
  const inference = quietInference();
  const opened = vi.fn(() => Promise.resolve(inference));
  const closedBefore: number[] = [];
  const onFailure = () => closedBefore.push(inference.close.mock.calls.length);
  const open = openSavedServer(configured(url, { inference: opened, onFailure }).config);
  await expect(open).rejects.toThrow(message);
  expect(closedBefore, "the failure is told before anything is closed").toEqual([0]);
  expect(inference.close).toHaveBeenCalledTimes(opened.mock.calls.length);
  await other?.close();
  await vi.waitFor(async () => {
    expect(await sessions(database)).toBe(0);
  }, 5_000);
  expect(process.getActiveResourcesInfo()).not.toContain("ProcessWrap");
  const stores = await openPostgres(url);
  await stores.close();
});

it("tells of a lost lock while it is being opened", async () => {
  const { url, db } = await ownDatabase();
  const lost = Promise.withResolvers<undefined>();
  const inference = async () => {
    await db.query(endLockSession);
    await lost.promise;
    return quietInference();
  };
  const onLost = () => {
    lost.resolve(undefined);
  };
  const { config, log } = configured(url, { inference, onLost });
  await expect(openSavedServer(config)).rejects.toThrow("Lost the database lock");
  expect(log).toEqual([{ level: "error", msg: "database lost" }]);
});
