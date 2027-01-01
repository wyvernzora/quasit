import { expect, it } from "vitest";

import {
  emptySettings,
  encodeSettings,
  maxSettingsBytes,
  type SettingsBytes,
} from "../../../src/saved/activate/settings/form.js";
import { selectedSettings } from "../../../src/saved/read/settings.js";
import { decisions } from "../../support/durable/decisions.js";
import { httpConnection, settingsOf } from "../../support/saved/operating.js";
import { completed, mail, operatingWorkspace, token } from "../../support/saved/operations.js";
import { withPostgres } from "../../support/store/database.js";

withPostgres("the settings of a run", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("are the stored bytes that it was admitted by, and no others, also once their digest was made to fit", async () => {
    const { pool, change } = await operatingWorkspace(url(), opening);
    completed(await change([mail, token]));
    const { rows } = await pool.query(`SELECT stored.id, stored.digest, policy AS bytes
      FROM quasit_settings_version AS stored JOIN quasit_activation ON settings_id = stored.id ORDER BY seq`);
    const [first, second] = rows as [SettingsBytes & { id: string }, SettingsBytes & { id: string }];
    const read = ({ id, digest }: typeof first) => selectedSettings(pool, { id, digest });
    expect(await read(first)).toEqual(emptySettings);
    expect(await read(second)).toMatchObject({ connections: [{ name: "mail", tools: ["send"] }] });

    const refusal = { damage: "selection_mismatch", selector: "settings" };
    const other = encodeSettings(settingsOf({ connections: [httpConnection("c1")] }));
    for (const { id, digest } of [first, second]) {
      const store = ({ bytes: policy, digest: beside }: SettingsBytes) =>
        pool.query("UPDATE quasit_settings_version SET policy = $2, digest = $3 WHERE id = $1", [id, policy, beside]);
      await store({ bytes: other.bytes, digest });
      await expect(selectedSettings(pool, { id, digest }), "other bytes").rejects.toMatchObject(refusal);
      await store({ bytes: new Uint8Array(maxSettingsBytes + 1), digest });
      await expect(selectedSettings(pool, { id, digest }), "not read").rejects.toMatchObject({
        name: "MissingRecords",
      });
      await store(other);
      await expect(selectedSettings(pool, { id, digest }), "with their digest").rejects.toMatchObject(refusal);
    }
  });
});
