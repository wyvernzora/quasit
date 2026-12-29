import { expect, test } from "vitest";

import { asAdmin, createDatabase, withPostgres } from "./database.js";

withPostgres("a database that exists", (_, database) => {
  test("is refused by a second create, which gives nothing that would drop it", async () => {
    const created = createDatabase(database).then(drop => drop());
    await expect(created).rejects.toThrow(`database "${database}" already exists`);
    expect((await asAdmin("SELECT FROM pg_database WHERE datname = $1", undefined, [database])).rowCount).toBe(1);
  });
});
