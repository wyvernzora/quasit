import { afterAll, beforeAll, expect, it } from "vitest";

import { QuasitError } from "@quasit/core";
import { openPostgres } from "@quasit/store-postgres";

import { asAdmin, databaseUrl, limits, randomName, withPostgres } from "./database.js";

withPostgres("errors the stores throw", () => {
  const role = { user: randomName("planted_user"), password: randomName("planted_password") };
  const database = randomName("planted_database");
  const task = randomName("planted_task");

  beforeAll(async () => {
    await asAdmin(`CREATE ROLE ${role.user} LOGIN PASSWORD '${role.password}'`);
    await asAdmin(`CREATE DATABASE ${database} OWNER ${role.user}`);
  });

  afterAll(async () => {
    await asAdmin(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await asAdmin(`DROP ROLE IF EXISTS ${role.user}`);
  });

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
      const header = { runId: "run-1", task, startedAt: 1 };
      await db.runs.create(header);
      errors.push(await rejection(db.runs.create(header)));
      errors.push(await rejection(db.runs.append("missing", { type: "ended", at: 2, status: "failed" })));
      await asAdmin(`ALTER TABLE quasit_runs ADD CONSTRAINT planted CHECK (task <> '${task}x')`, database);
      errors.push(await rejection(db.runs.create({ runId: "run-2", task: `${task}x`, startedAt: 1 })));
      await asAdmin("DROP TABLE quasit_run_events, quasit_trigger_states", database);
      errors.push(await rejection(db.runs.read(header.runId)));
      errors.push(await rejection(db.runs.append(header.runId, { type: "ended", at: 2, status: "failed" })));
      errors.push(await rejection(db.triggers.set("flow#schedule", { cursor: task })));
      errors.push(await rejection(db.triggers.get("flow#schedule")));
    } finally {
      await db.close();
    }
    const planted = [role.user, role.password, database, task, hostname, `:${port}`, "quasit_", "SELECT", "INSERT"];
    for (const error of errors) {
      const text = `${error.message}\n${String(error.stack)}`;
      for (const secret of planted) {
        expect(text).not.toContain(secret);
      }
    }
    expect(errors).toHaveLength(12);
  });
});
