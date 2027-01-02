import { beforeAll, expect, it } from "vitest";

import { QuasitError } from "@quasit/core";

import { openPostgres } from "../../src/store/open/postgres.js";
import {
  asAdmin,
  createDatabase,
  createRole,
  databaseUrl,
  limits,
  randomName,
  withPostgres,
} from "../support/store/database.js";

withPostgres("errors the stores throw", () => {
  const role = { user: randomName("planted_user"), password: randomName("planted_password") };
  const database = randomName("planted_database");
  const key = randomName("planted_key");

  beforeAll(() => createRole(role));
  beforeAll(() => createDatabase(database, `OWNER ${role.user}`));

  async function rejection(promise: Promise<unknown>) {
    const error: unknown = await promise.then(
      () => undefined,
      (rejected: unknown) => rejected,
    );
    expect(error).toBeInstanceOf(QuasitError);
    return error as QuasitError;
  }

  it("name no connection detail, statement or value", async () => {
    const url = databaseUrl(database, role);
    const { hostname, port } = new URL(url);
    const refused = new URL(url);
    refused.port = "1";
    const errors = [
      await rejection(openPostgres(databaseUrl(database, { ...role, password: `${role.password}x` }), limits)),
      await rejection(openPostgres(databaseUrl(`${database}_missing`, role), limits)),
      await rejection(openPostgres(refused.toString(), limits)),
      await rejection(openPostgres(`postgres://${role.user}:${role.password}@[${hostname}/${database}`, limits)),
    ];
    const db = await openPostgres(url, limits);
    try {
      errors.push(await rejection(openPostgres(url, limits)));
      await asAdmin(`ALTER TABLE quasit_kv ADD CONSTRAINT planted CHECK (key <> '${key}')`, database);
      errors.push(await rejection(db.keyValues.set("flow", key, 1)));
      await asAdmin("DROP TABLE quasit_kv", database);
      errors.push(await rejection(db.keyValues.get("flow", key)));
      errors.push(await rejection(db.keyValues.set("flow", "cursor", key)));
    } finally {
      await db.close();
    }
    const planted = [role.user, role.password, database, key, hostname, `:${port}`, "quasit_", "SELECT", "INSERT"];
    for (const error of errors) {
      const text = `${error.message}\n${String(error.stack)}`;
      for (const secret of planted) {
        expect(text).not.toContain(secret);
      }
    }
    expect(errors).toHaveLength(8);
  });
});
