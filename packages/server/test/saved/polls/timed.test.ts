import { expect, it, vi } from "vitest";

import { postgresOccupancyStore } from "../../../dist/store/occupancy/store.js";
import { databaseNow } from "../../../dist/store/saved/operations/live.js";
import { decisions } from "../../support/durable/decisions.js";
import { polledInstallation, type PolledInstallation } from "../../support/saved/polling.js";
import { nextServer, timedPolls } from "../../support/saved/timed-polls.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const patience = { timeout: 20_000, interval: 20 };
/** Before the look that comes after ten seconds. */
const soon = { ...patience, timeout: 8_000 };
const skipped = { level: "info", msg: "poll skipped", reason: "busy" };
const refused = (reason: string) => ({ level: "warn", msg: "poll refused", reason });

/** What an activation changes, and whether it has the automation polled at once, or a poll refused for a reason. */
const changes = [
  { what: "gives its target another input", given: { input: { tone: "dry" } } },
  { what: "sets another interval", given: { interval: 90_000 }, isPolled: true },
  { what: "switches it off", given: { enabled: false } },
  { what: "makes its cursor one of another source", settings: { sends: 0 }, reason: "unconfirmed" },
];

/** Have each poll wait before it is reserved, from now on until all are let go. */
function holdReservations({ host }: PolledInstallation) {
  const { transact } = host;
  const held: PromiseWithResolvers<undefined>[] = [];
  const waiting: typeof transact = async work => {
    const one = Promise.withResolvers<undefined>();
    held.push(one);
    await one.promise;
    return transact(work);
  };
  Object.assign(host, { transact: waiting });
  const letGo = () => {
    Object.assign(host, { transact });
    held.forEach(({ resolve }) => {
      resolve(undefined);
    });
  };
  return { held, letGo };
}

/** Else the automation could be among the first without having been due the longest. */
function nameLast({ host }: PolledInstallation, automationId: string) {
  const { reads } = host;
  const query = async (text: string, values?: unknown[]) => {
    const result = (await reads.query(text, values)) as { rows: { automationId?: string }[] };
    result.rows.sort(
      (one, two) => Number(one.automationId === automationId) - Number(two.automationId === automationId),
    );
    return result;
  };
  Object.assign(host, { reads: { query } });
}

/** Have this done before each look reads the timers, when it has read what is live. */
function beforeTimers({ host }: PolledInstallation, work: () => Promise<unknown>) {
  const { reads } = host;
  const query = async (text: string, values?: unknown[]) => {
    await (text.includes("discarded_through") && work());
    return reads.query(text, values);
  };
  Object.assign(host, { reads: { query } });
}

/** Have no look go on before a poll is stored and over. */
function letFirstEnd(installation: PolledInstallation) {
  const { stored, untilFree } = installation;
  beforeTimers(installation, async () => {
    await expect.poll(async () => (await stored()).length, patience).toBeGreaterThan(0);
    await untilFree();
  });
}

withPostgres("the polls of saved automations in time", (url, databaseName) => {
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

  it.each(changes)("go by an activation that $what", async ({ settings = {}, given, isPolled = false, reason }) => {
    const installation = await polledInstallation(url(), opening);
    const { change, cursor, stored, untilFree, untilInstalled, automationId } = installation;
    const { log, looked, transactions } = await timedPolls(installation);
    await expect.poll(cursor, patience).toBe(1);
    await untilFree();
    const before = transactions();
    await change(settings, given);
    await untilInstalled();
    await looked();
    await expect.poll(stored, patience).toHaveLength(isPolled ? 2 : 1);
    expect(transactions() > before).toBe(isPolled || reason !== undefined);
    expect(log.filter(({ msg }) => msg === "poll refused")).toEqual(
      reason ? [{ ...refused(reason), automation: automationId }] : [],
    );
    await untilFree();
  });

  it.each([
    { what: "its action, untold,", given: { input: { tone: "dry" } }, isSeen: false },
    { what: "its timer", given: { interval: 90_000 }, isSeen: true },
  ])("ask again at once where $what changed while a poll was prepared", async ({ given, isSeen }) => {
    const installation = await polledInstallation(url(), opening);
    const { change, stored, untilFree, untilInstalled } = installation;
    const { looked } = await timedPolls(installation);
    const { held, letGo } = holdReservations(installation);
    await expect.poll(() => held.length, patience).toBe(1);
    await change({}, given);
    await untilInstalled();
    await (isSeen && looked());
    held[0]?.resolve(undefined);
    await expect.poll(() => held.length, soon).toBe(2);
    letGo();
    await expect.poll(stored, patience).toHaveLength(1);
    await untilFree();
  });

  it("go by the new interval alone where it came while what is live was read", async () => {
    const installation = await polledInstallation(url(), opening);
    const { change, reservedAt, untilFree } = installation;
    const activated = vi.fn(() => change({}, { interval: 6_000 }));
    beforeTimers(installation, async () => activated.mock.calls.length > 0 || activated());
    const { looked } = await timedPolls(installation);
    const { held, letGo } = holdReservations(installation);
    await expect.poll(() => held.length, patience).toBe(1);
    await looked();
    letFirstEnd(installation);
    letGo();
    await expect.poll(reservedAt, patience).toHaveLength(2);
    const [one = NaN, two = NaN] = await reservedAt();
    expect(two - one).toBeGreaterThan(3_000);
    await untilFree();
  });

  it("skip a time that passes while a poll is prepared, also if its source is over at once", async () => {
    const everyMs = 4_000;
    const installation = await polledInstallation(url(), opening, { everyMs });
    const { reservedAt, untilFree } = installation;
    await timedPolls(installation);
    const { held, letGo } = holdReservations(installation);
    await expect.poll(() => held.length, patience).toBe(1);
    await new Promise(resolve => setTimeout(resolve, everyMs));
    letFirstEnd(installation);
    letGo();
    await expect.poll(reservedAt, patience).toHaveLength(2);
    const [one = NaN, two = NaN] = await reservedAt();
    expect(two - one).toBeGreaterThan(everyMs / 2);
    await untilFree();
  });

  it("skip a time at which the automation is busy", async () => {
    const installation = await polledInstallation(url(), opening);
    const { pool, stored, automationId } = installation;
    await postgresOccupancyStore(pool).open(automationId, { kind: "poll", id: "another" }, await databaseNow(pool));
    const { log, looked } = await timedPolls(installation);
    await expect.poll(() => log, patience).toEqual([{ ...skipped, automation: automationId }]);
    await looked();
    expect([log.length, await stored()]).toEqual([1, []]);
  });

  it("wait for a connection that is being installed, which is told once", async () => {
    const installation = await polledInstallation(url(), opening);
    const { present, stored, untilFree, automationId } = installation;
    present.isInstalling = true;
    const { log, looked, transactions } = await timedPolls(installation);
    const line = { ...refused("unavailable"), automation: automationId };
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
    const { host, stored, automationId } = installation;
    const read = Promise.withResolvers<undefined>();
    Object.assign(host.keyValues, { get: () => read.promise });
    const { close, log, transactions } = await timedPolls(installation);
    await expect.poll(() => log.length, patience).toBeGreaterThan(1);
    expect(log).toEqual(log.map(() => ({ ...skipped, automation: automationId })));
    // One to look for earlier ones and one to reserve: none was asked for again.
    expect(transactions()).toBe(2);
    const times = log.length;
    let hasClosed = false;
    const closing = close().then(() => (hasClosed = true));
    await new Promise(resolve => setTimeout(resolve, 1_500));
    expect([hasClosed, log.length]).toEqual([false, times]);
    read.resolve(undefined);
    await closing;
    expect(await stored()).toEqual([{ disposition: "cancelled", reason: null, started: false }]);
  });

  it("prepare twenty at once, those due the longest first, whose sources then wait without a place", async () => {
    const installation = await polledInstallation(url(), opening, { does: { reads: true } });
    const { host, others, pool, present, stored, untilInstalled, automationId: longest } = installation;
    const read = Promise.withResolvers<undefined>();
    Object.assign(host.keyValues, { get: () => read.promise });
    await others(20);
    nameLast(installation, longest);
    present.isInstalling = true;
    const { close, log, look, looked } = await timedPolls(installation);
    await expect.poll(() => log.length, patience).toBe(21);
    const { held, letGo } = holdReservations(installation);
    look();
    await expect.poll(() => held.length, patience).toBe(20);
    present.isInstalling = false;
    // It is due from now on, later than the refused one that no place is left for.
    await others(1);
    await untilInstalled();
    await looked();
    expect(held.length).toBe(20);

    held[0]?.resolve(undefined);
    await expect.poll(() => held.length, soon).toBe(21);
    held[20]?.resolve(undefined);
    const pollsOf = "SELECT FROM quasit_poll_attempt WHERE workflow_id = $1";
    await expect.poll(async () => (await pool.query(pollsOf, [longest])).rowCount, soon).toBe(1);
    const closing = close();
    letGo();
    read.resolve(undefined);
    await closing;
    expect((await stored()).map(({ disposition }) => disposition)).toEqual(["cancelled", "cancelled"]);
  });
});
