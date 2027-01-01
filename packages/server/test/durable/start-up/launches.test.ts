import { setImmediate } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import { asAdmin, randomName } from "../../support/store/database.js";
import { onProbation, probationMs, probationWindowMs } from "../../../dist/durable/start-up/launches.js";
import { durableProcess } from "../../support/durable/child.ts";
import { fakeClock } from "../../support/durable/clock.ts";
import { longGraceMs } from "../../support/durable/closing.ts";
import { executed, hold, marks, storedRun } from "../../support/durable/recorded.ts";

it("a launch is on probation for 5 minutes, and two that fail within 15 hold the runs", () => {
  expect([probationMs, probationWindowMs]).toEqual([300_000, 900_000]);
});

it("a probation whose pass cannot be recorded is tried again after another, and one that passed is over", async () => {
  const clock = fakeClock();
  const pass = vi.fn(() => Promise.resolve()).mockRejectedValueOnce(new Error("The database is away"));
  onProbation(clock, pass);
  for (const calls of [1, 2, 2]) {
    clock.advance(probationMs);
    await setImmediate();
    expect(pass).toHaveBeenCalledTimes(calls);
  }
});

it("a probation called off while its pass is being recorded does not start again when that fails", async () => {
  const clock = fakeClock();
  const recording = Promise.withResolvers<undefined>();
  const pass = vi.fn(() => recording.promise.then(() => undefined));
  const callOff = onProbation(clock, pass);
  clock.advance(probationMs);
  callOff();
  recording.reject(new Error("The database is away"));
  await setImmediate();
  expect(clock.armed()).toBe(0);
  expect(pass).toHaveBeenCalledTimes(1);
});

it("a close calls off the probation", async () => {
  const server = durableProcess();
  await server.ask("open", randomName("quasit_test"), { beginsAt: 0 });
  expect(await server.ask("armed")).toBe(1);
  await server.ask("closeRuns", "0");
  expect(await server.ask("armed")).toBe(0);
});

it("a close deletes the mark as it begins, so that a kill within its grace is no failed launch", async () => {
  const database = randomName("quasit_test");
  const server = durableProcess();
  await server.ask("open", database);
  await server.ask("ready");
  await hold(database, "one");
  await server.ask("start", "one");
  await expect.poll(() => executed(database, "one"), { timeout: 10_000 }).toEqual(["first", "second"]);
  const closed = server.ask("closeRuns", String(longGraceMs)).then(
    () => "closed",
    () => "killed",
  );
  await expect.poll(() => marks(database), { timeout: 10_000 }).toBe(0);
  await server.kill();
  expect(await closed).toBe("killed");
});

it("a close whose first deletion of the mark fails tries once more at its end", async () => {
  const database = randomName("quasit_test");
  const server = durableProcess();
  await server.ask("open", database);
  await asAdmin(
    `CREATE SEQUENCE deletions;
     CREATE FUNCTION refuse_for_test() RETURNS trigger LANGUAGE plpgsql AS
       $$ BEGIN IF nextval('deletions') = 1 THEN RAISE EXCEPTION 'Away'; END IF; RETURN OLD; END $$;
     CREATE TRIGGER refuse_for_test BEFORE DELETE ON quasit_durable_launches
       FOR EACH ROW EXECUTE FUNCTION refuse_for_test()`,
    database,
  );
  expect(await server.ask("closeRuns", "0")).toEqual({ status: "stopped" });
  expect(await marks(database)).toBe(0);
});

it("a close that cannot delete the mark says so, with the library shut down and the process free to launch", async () => {
  const database = randomName("quasit_test");
  const server = durableProcess();
  await server.ask("open", database);
  await asAdmin("DROP TABLE quasit_durable_launches", database);
  await expect(server.ask("closeRuns", "0")).rejects.toThrow('"quasit_durable_launches" does not exist');
  await expect(server.ask("workflows")).rejects.toThrow("`DBOS.launch()` must be called before");
  await expect(server.ask("launch")).resolves.toBeUndefined();
});

it("opening that fails once the library is launched shuts it down", async () => {
  const database = randomName("quasit_test");
  const first = durableProcess();
  await first.ask("open", database);
  await first.ask("start", "one");
  await first.ask("cancel", "one");
  await first.ask("closeRuns", "0");
  const server = durableProcess();
  expect(await server.ask("failThenHold", database)).toBe("Error: The clock is broken");
  const enqueue = "UPDATE dbos.workflow_status SET status = 'ENQUEUED', recovery_attempts = 0 WHERE workflow_uuid = $1";
  await asAdmin(enqueue, database, ["one"]);
  // Time for many polls of the queue, were the library still launched.
  await new Promise(resolve => setTimeout(resolve, 500));
  expect(await storedRun(database, "one")).toMatchObject({ status: "ENQUEUED", recovery_attempts: "0" });
});
