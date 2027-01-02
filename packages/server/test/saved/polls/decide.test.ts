import { expect, it, onTestFinished, vi } from "vitest";

import { codes } from "@quasit/core";

import { savedPolls } from "../../../dist/saved/polls/open.js";
import { decisions } from "../../support/durable/decisions.js";
import { polledInstallation, type PolledInstallation, runIdOf } from "../../support/saved/polling.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const patience = { timeout: 10_000, interval: 20 };

/** Have the clock that how long something takes is measured by go ahead of the timers. */
function leapingClock() {
  const now = performance.now.bind(performance);
  let aheadMs = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now() + aheadMs);
  onTestFinished(() => {
    clock.mockRestore();
  });
  return (ms: number) => {
    aheadMs += ms;
  };
}

/** From the request of the source on, have each decision do all its work and then be rolled back, until `mend`. */
function breakDecisions({ database, present, server }: PolledInstallation) {
  const fault = {
    tries: 0,
    mend: () => {
      present.database = Promise.resolve(database);
    },
  };
  const decide: typeof database.decide = work =>
    database.decide(async scope => {
      await work(scope);
      fault.tries += 1;
      throw new Error("sentinel of the decision");
    });
  server.meanwhile(() => {
    present.database = Promise.resolve({ ...database, decide });
    return Promise.resolve();
  });
  return fault;
}

/** A poll whose decision has failed for so long by the clock, which was just told. */
async function undecided(installation: PolledInstallation, failsForMs: number) {
  const { asked, host, log, automationId } = installation;
  const over = new AbortController();
  const polls = savedPolls({ ...host, over: over.signal });
  const leap = leapingClock();
  const fault = breakDecisions(installation);
  const { answer, settled } = polls.poll(await asked());
  const nextTry = async () => {
    const { tries } = fault;
    await expect.poll(() => fault.tries, patience).toBeGreaterThan(tries);
  };
  // The first try has failed for sure once there is a second one.
  await nextTry();
  await nextTry();
  expect(log).toEqual([]);
  leap(failsForMs);
  const line = { level: "error", msg: "poll not decided", automation: automationId, error: codes.internal };
  await expect.poll(() => log, patience).toEqual([line]);
  return { answer, fault, leap, line, nextTry, over, polls, settled };
}

withPostgres("a poll whose decision keeps failing", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is decided by the same server once the fault is over, which is told once, and the next one goes on", async () => {
    const installation = await polledInstallation(url(), opening, { does: { sends: 1 } });
    const { cursor, log, output, polled, pool, server, stored, automationId } = installation;
    const runs = async () => (await pool.query("SELECT run_id AS id FROM quasit_run_admission")).rows as unknown[];
    const { answer, fault, line, nextTry, settled } = await undecided(installation, 31_000);
    await nextTry();
    expect([await cursor(), await runs()]).toEqual([undefined, []]);
    fault.mend();
    await settled;
    const runId = runIdOf(await answer);
    const ended = { level: "info", msg: "poll ended", automation: automationId, outcome: "admitted" };
    expect(log).toEqual([line, { ...ended, runId }]);
    await expect(output(runId)).resolves.toMatchObject({ items: [{ after: 0 }] });
    expect(await runs()).toEqual([{ id: runId }]);
    expect(server.calls).toHaveLength(1);

    await expect(output(runIdOf(await polled()))).resolves.toMatchObject({ items: [{ after: 1 }] });
    const admitted = { disposition: "admitted", reason: null, started: true };
    expect([await stored(), await cursor()]).toEqual([[admitted, admitted], 2]);
  });

  it("is tried at once as it is stopped, and soon again from then on, however long it fails", async () => {
    const installation = await polledInstallation(url(), opening, { does: { sends: 1 } });
    const { fault, leap, nextTry, polls } = await undecided(installation, 3_600_000);
    const closing = polls.close();
    await nextTry();
    leap(3_600_000);
    await nextTry();
    await nextTry();
    fault.mend();
    await closing;
    expect(await installation.stored()).toEqual([{ disposition: "cancelled", reason: null, started: false }]);
  });

  it("is not tried again once the host is over, which ends the pause", async () => {
    const installation = await polledInstallation(url(), opening, { does: { sends: 1 } });
    const { answer, fault, line, over, settled } = await undecided(installation, 3_600_000);
    fault.mend();
    over.abort(new Error("sentinel of the host"));
    await settled;
    await expect(answer).rejects.toThrow("sentinel of the host");
    expect(installation.log).toEqual([line]);
    expect(await installation.stored()).toEqual([{ disposition: null, reason: null, started: false }]);
  });
});
