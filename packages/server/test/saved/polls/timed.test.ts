import { expect, it, vi } from "vitest";

import { postgresOccupancyStore } from "../../../dist/store/occupancy/store.js";
import { databaseNow } from "../../../dist/store/saved/operations/live.js";
import { decisions } from "../../support/durable/decisions.js";
import { polledInstallation, type PolledInstallation } from "../../support/saved/polling.js";
import { ofPreparation } from "../../support/saved/scheduling.js";
import { nextServer, timedPolls } from "../../support/saved/timed-polls.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const patience = { timeout: 20_000, interval: 20 };
const skipped = { level: "info", msg: "poll skipped", reason: "busy" };
const refused = (reason: string) => ({ level: "warn", msg: "poll refused", reason });

interface Change {
  readonly what: string;
  readonly change: (installation: PolledInstallation) => Promise<unknown>;
  /** If it has the workflow polled at once. */
  readonly isPolled?: boolean;
  /** If it has a poll asked for that is refused, for this reason. */
  readonly reason?: string;
}

const changes: readonly Change[] = [
  { what: "gives its target another input", change: ({ change }) => change({}, { input: { tone: "dry" } }) },
  { what: "sets another interval", change: ({ change }) => change({}, { interval: 90_000 }), isPolled: true },
  { what: "switches it off", change: ({ change }) => change({}, { enabled: false }) },
  {
    what: "makes its cursor one of another source",
    change: ({ change }) => change({ sends: 0 }),
    reason: "unconfirmed",
  },
];

withPostgres("the polls of saved workflows in time", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("begin at once and then each interval from the cursor of the one before, also in the next server", async () => {
    const everyMs = 6_000;
    const installation = await polledInstallation(url(), opening, { everyMs });
    const { cursor, pool, reservedAt, untilFree } = installation;
    const first = await timedPolls(installation);
    await expect.poll(reservedAt, patience).toHaveLength(2);
    // Else the close cancels it, and the next server need not wait.
    await untilFree();
    await first.close();
    const { looked } = await nextServer(installation, opening.terminate);
    await looked();
    const [one = NaN, two = NaN, ...others] = await reservedAt();
    expect(others).toEqual([]);
    // Else the next server had no interval left to wait for.
    expect((await databaseNow(pool)) - two).toBeLessThan(everyMs);

    await expect.poll(reservedAt, patience).toHaveLength(3);
    const [, , three = NaN] = await reservedAt();
    // What comes between the time that a poll is due and its reservation is not the same each time.
    expect(two - one).toBeGreaterThan(everyMs - 1_000);
    expect(three - two).toBeGreaterThanOrEqual(everyMs);
    await expect.poll(cursor, patience).toBe(3);
    await untilFree();
  });

  it("let go of one that an earlier server left, and go on", async () => {
    const installation = await polledInstallation(url(), opening, { does: { sends: 1 }, everyMs: 2_000 });
    const { asked, polls, server, stored } = installation;
    const sent = Promise.withResolvers<undefined>();
    server.present.onSend = () => sent.promise;
    const left = polls.poll(await asked());
    await expect.poll(() => server.calls, patience).toHaveLength(1);
    server.present.onSend = () => Promise.resolve();
    await nextServer(installation, opening.terminate);
    await expect.poll(async () => (await stored()).length, patience).toBeGreaterThan(1);
    sent.resolve(undefined);
    await left.settled;
    const ends = [{ disposition: "interrupted" }, { disposition: "admitted", started: true }];
    await expect.poll(async () => (await stored()).slice(0, 2), patience).toMatchObject(ends);
  });

  it.each(changes)("go by an activation that $what", async ({ change, isPolled = false, reason }) => {
    const installation = await polledInstallation(url(), opening);
    const { cursor, stored, untilFree, untilInstalled, workflowId } = installation;
    const { log, looked, transactions } = await timedPolls(installation);
    await expect.poll(cursor, patience).toBe(1);
    await untilFree();
    const before = transactions();
    await change(installation);
    await untilInstalled();
    await looked();
    await expect.poll(stored, patience).toHaveLength(isPolled ? 2 : 1);
    expect(transactions() > before).toBe(isPolled || reason !== undefined);
    expect(log.filter(({ msg }) => msg === "poll refused")).toEqual(
      reason ? [{ ...refused(reason), workflow: workflowId }] : [],
    );
    await untilFree();
  });

  it("go by another timer that came while the poll of the one before was prepared", async () => {
    const installation = await polledInstallation(url(), opening);
    const { change, host, stored, untilFree, untilInstalled, workflowId } = installation;
    const { reads } = host;
    const preparing = Promise.withResolvers<undefined>();
    const held = Promise.withResolvers<undefined>();
    const query = async (text: string, values?: unknown[]) => {
      if (text.includes(ofPreparation)) {
        preparing.resolve(undefined);
        await held.promise;
      }
      return reads.query(text, values);
    };
    Object.assign(host, { reads: { query } });
    const { log, look, looked } = await timedPolls(installation);
    await preparing.promise;
    await change({}, { interval: 90_000 });
    await untilInstalled();
    await looked();
    expect(log).toEqual([{ ...skipped, workflow: workflowId }]);
    held.resolve(undefined);
    const afterLook = () => {
      look();
      return stored();
    };
    await expect.poll(afterLook, patience).toHaveLength(1);
    await untilFree();
  });

  it("skip a time at which the workflow is busy", async () => {
    const installation = await polledInstallation(url(), opening);
    const { pool, stored, workflowId } = installation;
    await postgresOccupancyStore(pool).open(workflowId, { kind: "poll", id: "another" }, await databaseNow(pool));
    const { log, looked } = await timedPolls(installation);
    await expect.poll(() => log, patience).toEqual([{ ...skipped, workflow: workflowId }]);
    await looked();
    expect([log.length, await stored()]).toEqual([1, []]);
  });

  it("wait for a connection that is being installed, which is told once", async () => {
    const installation = await polledInstallation(url(), opening);
    const { present, stored, untilFree, workflowId } = installation;
    present.isInstalling = true;
    const { log, looked, transactions } = await timedPolls(installation);
    const line = { ...refused("unavailable"), workflow: workflowId };
    await expect.poll(() => log, patience).toEqual([line]);
    const before = transactions();
    await looked();
    expect(transactions()).toBeGreaterThan(before);
    expect([log, await stored()]).toEqual([[line], []]);
    present.isInstalling = false;
    await expect.poll(stored, patience).toHaveLength(1);
    await untilFree();
  });

  it("skip the times of a poll that goes on, and close once its source has let go", async () => {
    const installation = await polledInstallation(url(), opening, { does: { reads: true }, everyMs: 1_000 });
    const { host, stored, workflowId } = installation;
    const read = Promise.withResolvers<undefined>();
    Object.assign(host.keyValues, { get: () => read.promise });
    const { close, log } = await timedPolls(installation);
    await expect.poll(() => log.length, patience).toBeGreaterThan(1);
    expect(log).toEqual(log.map(() => ({ ...skipped, workflow: workflowId })));
    const times = log.length;
    let hasClosed = false;
    const closing = close().then(() => (hasClosed = true));
    await new Promise(resolve => setTimeout(resolve, 1_500));
    expect([hasClosed, log.length]).toEqual([false, times]);
    read.resolve(undefined);
    await closing;
    expect(await stored()).toEqual([{ disposition: "cancelled", reason: null, started: false }]);
  });

  it("have twenty of them at work, those due the longest first, and the next once one has settled", async () => {
    const installation = await polledInstallation(url(), opening, { does: { reads: true, ends: "empty" } });
    const { asked, host, others, polled, pool, stored, workflowId: longest } = installation;
    const { reads } = host;
    await others(21);
    await polled(await asked(longest));
    await pool.query("UPDATE quasit_poll_attempt SET reserved_at = reserved_at - 3600000");
    const query = async (text: string, values?: unknown[]) => {
      const result = (await reads.query(text, values)) as { rows: { workflowId?: string }[] };
      // Else it could be among the first without having been due the longest.
      result.rows.sort((one, two) => Number(one.workflowId === longest) - Number(two.workflowId === longest));
      return result;
    };
    const held: PromiseWithResolvers<undefined>[] = [];
    const get = () => {
      const reading = Promise.withResolvers<undefined>();
      held.push(reading);
      return reading.promise;
    };
    Object.assign(host, { reads: { query }, keyValues: { ...host.keyValues, get } });
    const { close, looked } = await timedPolls(installation);
    await expect.poll(() => held.length, patience).toBe(20);
    await looked();
    const pollsOf = "SELECT FROM quasit_poll_attempt WHERE workflow_id = $1";
    expect([held.length, (await pool.query(pollsOf, [longest])).rows.length]).toEqual([20, 2]);

    held[0]?.resolve(undefined);
    // Before the look that comes after ten seconds.
    await expect.poll(() => held.length, { ...patience, timeout: 8_000 }).toBe(21);
    const closing = close();
    held.forEach(({ resolve }) => {
      resolve(undefined);
    });
    await closing;
    const ends = (await stored()).map(({ disposition }) => disposition);
    expect(ends.sort()).toEqual([...Array<string>(20).fill("cancelled"), "empty", "empty"]);
  });
});
