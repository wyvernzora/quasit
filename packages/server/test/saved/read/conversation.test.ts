import { expect, it } from "vitest";

import { encodeSettings } from "../../../src/saved/activate/settings/form.js";
import { admittedToShowConversation } from "../../../src/saved/read/conversation.js";
import { decisions } from "../../support/durable/decisions.js";
import { settingsOf } from "../../support/saved/operating.js";
import { operatingWorkspace } from "../../support/saved/operations.js";
import { withPostgres } from "../../support/store/database.js";

const capturing = (captureConversation: boolean) => encodeSettings(settingsOf({ server: { captureConversation } }));
const on = capturing(true);
const off = capturing(false);

withPostgres("the conversation of a run of saved tasks", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("may be shown as the settings say that the run was admitted by", async () => {
    const { pool } = await operatingWorkspace(url(), opening);
    const [row] = (await pool.query("SELECT id FROM quasit_settings_version")).rows as [{ id: string }];
    const store = ({ bytes, digest }: typeof on) =>
      pool.query("UPDATE quasit_settings_version SET policy = $2, digest = $3 WHERE id = $1", [row.id, bytes, digest]);
    const shown = (digest: string, { id } = row) => admittedToShowConversation(pool, { id, digest });

    await store(on);
    expect(await shown(on.digest)).toBe(true);
    expect(await shown(off.digest), "another digest").toBe(false);
    expect(await shown(on.digest, { id: "gone" }), "no settings").toBe(false);
    await store({ bytes: on.bytes, digest: off.digest });
    expect(await shown(off.digest), "other bytes under the digest").toBe(false);
    await store(off);
    expect(await shown(off.digest)).toBe(false);
    const unavailable = { query: () => Promise.reject(new Error("The database is away")) };
    const selected = { id: row.id, digest: on.digest };
    await expect(admittedToShowConversation(unavailable, selected)).rejects.toMatchObject({ code: "unavailable" });
  });
});
