import { beforeAll, expect, it, onTestFinished } from "vitest";

import { asAdmin, randomName } from "../../../store-postgres/test/database.js";
import { testDatabaseUrl } from "../../../store-postgres/test/database-url.js";
import { durableProcess } from "../support/durable/child.ts";
import { sessionsPerWorker } from "../support/durable/worker.ts";

// Without a usable URL the file fails once.
beforeAll(testDatabaseUrl);

/** The sessions clients have on the database. Autovacuum, which starts when it likes, is listed there too. */
async function sessions(database: string) {
  const sql = "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = $1 AND backend_type = 'client backend'";
  return ((await asAdmin(sql, undefined, [database])).rows[0] as { n: number }).n;
}

async function exists(database: string) {
  return (await asAdmin("SELECT FROM pg_database WHERE datname = $1", undefined, [database])).rowCount === 1;
}

function isRunning(pid: number) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

it("the SDK launches on an empty database, again after a clean shutdown, and is shut down by a close", async () => {
  const worker = durableProcess();
  await worker.ask("open", randomName("quasit_test"));
  expect(await worker.ask("greet", "first")).toBe("hello first");
  await worker.ask("shutdown");
  await worker.ask("launch");
  expect(await worker.ask("greet", "second")).toBe("hello second");
  expect(await worker.ask("workflows")).toEqual([
    ["first", "SUCCESS"],
    ["second", "SUCCESS"],
  ]);
  await worker.ask("close");
  await expect(worker.ask("greet", "third")).rejects.toThrow("`DBOS.launch()` must be called before");
});

it("a busy worker keeps to its sessions, a shutdown ends them all, and a close drops the database", async () => {
  const database = randomName("quasit_test");
  const worker = durableProcess();
  await worker.ask("open", database);
  // The pools keep a session for 10 s after its last use, so what is open now is the most the burst had open.
  await worker.ask("greetMany", "50");
  expect(await sessions(database)).toBe(sessionsPerWorker);
  await worker.ask("shutdown");
  await expect.poll(() => sessions(database), { timeout: 5_000 }).toBe(0);
  expect(await exists(database)).toBe(true);
  await worker.ask("close");
  expect(await exists(database)).toBe(false);
});

it("a worker whose parent is killed ends, and its sessions with it", async () => {
  const database = randomName("quasit_test");
  const parent = durableProcess();
  const pid = (await parent.ask("openInChild", database)) as number;
  onTestFinished(async () => {
    if (isRunning(pid)) {
      process.kill(pid, "SIGKILL");
    }
    await asAdmin(`DROP DATABASE ${database} WITH (FORCE)`);
  });
  expect(isRunning(pid)).toBe(true);
  expect(await sessions(database)).toBeGreaterThan(0);
  await parent.kill();
  await expect.poll(() => isRunning(pid), { timeout: 10_000 }).toBe(false);
  await expect.poll(() => sessions(database), { timeout: 10_000 }).toBe(0);
});
