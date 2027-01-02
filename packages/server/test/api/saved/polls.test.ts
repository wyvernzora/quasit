import { expect, it, vi } from "vitest";

import { lookupReceipt, pollAutomation, readPoll, stopPoll } from "@quasit/api/internal";

import { decisions, replace } from "../../support/durable/decisions.js";
import { principal } from "../../support/durable/saves.js";
import { apiOn, refusalOf } from "../../support/saved/api.js";
import { polledInstallation, type PolledInstallation, runIdOf } from "../../support/saved/polling.js";
import { nextServer, timedPolls } from "../../support/saved/timed-polls.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const patience = { timeout: 20_000, interval: 50 };
const missing = { status: 404, code: "not_found" };
const conflict = (reason: string) => ({ status: 409, code: "conflict", reason });
const switchedOff = { enabled: false };

/** A request to poll the automation as it is now, under an ID of its own. */
async function requestTo({ asked, stamp }: PolledInstallation) {
  const { actionGeneration } = await asked();
  return { requestId: (await stamp()).requestId, actionGeneration: String(actionGeneration) };
}

const started = async ({ pool }: PolledInstallation) =>
  (await pool.query("SELECT run_id AS id, actor FROM quasit_run_admission")).rows as unknown[];

/** The server after that of the installation, whose commands are carried out on its own session too. */
async function succeeding(installation: PolledInstallation, terminate: Parameters<typeof nextServer>[1]) {
  const { log, ...polls } = await nextServer(installation, terminate);
  const { host, requesting } = installation;
  return { log, services: { polls, starting: { ...requesting, transact: host.transact } } };
}

/** Have the source wait where it reads, until the function that is answered is called. */
function heldReads({ host }: PolledInstallation) {
  const read = Promise.withResolvers<undefined>();
  Object.assign(host.keyValues, { get: () => read.promise });
  return () => {
    read.resolve(undefined);
  };
}

withPostgres("one poll of a saved automation", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("is told as it stands, with the run that it started", async () => {
    const installation = await polledInstallation(url(), opening);
    const { asked, polled, automationId } = installation;
    const request = await asked();
    const runId = runIdOf(await polled(request));
    const { via } = await apiOn(installation);
    const { decisionId } = request;
    expect(await readPoll(decisionId, { via })).toEqual({ decisionId, automationId, disposition: "admitted", runId });
    expect(await refusalOf(readPoll("gone", { via }))).toEqual(missing);
  });

  it("is begun once by two requests alike while its timer is off, and told the same by the next server", async () => {
    const installation = await polledInstallation(url(), opening);
    const { change, polls, pool, stored, untilFree, automationId } = installation;
    await change({}, switchedOff);
    const { viaOf } = await apiOn(installation);
    const via = await viaOf({ polls });
    const request = await requestTo(installation);
    const { requestId } = request;
    const [one, other] = await Promise.all([1, 2].map(() => pollAutomation(automationId, request, { via })));
    const decisionId = one?.result.decisionId ?? "";
    const begun = { state: "completed", requestId, result: { decisionId, automationId } };
    expect([one, other]).toMatchObject([begun, begun]);
    await expect.poll(() => readPoll(decisionId, { via }), patience).toMatchObject({ disposition: "admitted" });
    await untilFree();

    const { log, services } = await succeeding(installation, opening.terminate);
    const next = await viaOf(services);
    const again = await pollAutomation(automationId, request, { via: next });
    expect(again.result).toEqual(await readPoll(decisionId, { via: next }));
    expect(await lookupReceipt({ requestId }, { via: next })).toEqual(again);
    expect(await stored()).toHaveLength(1);
    expect(await started(installation)).toEqual([{ id: again.result.runId, actor: principal }]);

    // Nothing of what is live can be read from here on, which the answer does not need.
    await pool.query("UPDATE quasit_validation SET evidence = '\\x00'::bytea WHERE octet_length(evidence) > 0");
    expect(await pollAutomation(automationId, request, { via: next })).toEqual(again);
    expect(log).toEqual([]);
  });

  it.each([
    { arrives: true, disposition: "interrupted", runs: 0 },
    { arrives: false, disposition: "admitted", runs: 1 },
  ])("is begun once if nobody knows whether it was, and it was: $arrives", async given => {
    const { arrives, disposition, runs } = given;
    const installation = await polledInstallation(url(), opening);
    const { change, polls, session, stored, automationId } = installation;
    await change({}, switchedOff);
    const { viaOf } = await apiOn(installation);
    const request = await requestTo(installation);
    // Of the two that the request makes, the one that reserves the poll.
    replace(session, "COMMIT", async query => {
      const { rowCount } = await session.query("SELECT FROM quasit_poll_attempt");
      if (rowCount === 0) {
        return query("COMMIT");
      }
      await (arrives && query("COMMIT"));
      throw new Error("Query read timeout");
    });
    const first = pollAutomation(automationId, request, { via: await viaOf({ polls }) });
    expect(await refusalOf(first)).toEqual({ status: 503, code: "unavailable" });

    const via = await viaOf((await succeeding(installation, opening.terminate)).services);
    const { result } = await pollAutomation(automationId, request, { via });
    await expect.poll(() => readPoll(result.decisionId, { via }), patience).toMatchObject({ disposition });
    expect([(await stored()).length, (await started(installation)).length]).toEqual([1, runs]);
  });

  it("is refused for what keeps it from beginning, and begun by the same request once nothing does", async () => {
    const does = { reads: true };
    const installation = await polledInstallation(url(), opening, { does });
    const { change, polls, present, requesting, untilFree, untilInstalled, automationId } = installation;
    const { viaOf } = await apiOn(installation);
    const via = await viaOf({ polls });
    const release = heldReads(installation);
    const request = await requestTo(installation);
    const refused = (sent = request, id = automationId, as = via) => refusalOf(pollAutomation(id, sent, { via: as }));
    const starting = { ...requesting, mayStart: () => Promise.resolve(false) };
    expect(await refused(request, automationId, await viaOf({ polls, starting }))).toEqual({
      ...{ status: 403, code: "forbidden" },
    });
    expect(await refused(request, "gone")).toEqual(missing);
    const another = { ...request, actionGeneration: "99" };
    expect(await refused(another)).toEqual(conflict("stale"));
    present.isInstalling = true;
    expect(await refused()).toEqual(conflict("automation_unavailable"));
    present.isInstalling = false;
    const begun = await pollAutomation(automationId, request, { via });
    expect(begun.result).toMatchObject({ automationId, disposition: "running" });
    expect([await refused(another), await refused(request, "gone")]).toEqual([conflict("reused"), conflict("reused")]);
    expect(await refused(await requestTo(installation))).toEqual(conflict("automation_busy"));
    release();
    await untilFree();
    await change({});
    await untilInstalled();
    expect(await refused(await requestTo(installation))).toEqual(conflict("cursor_unconfirmed"));
  });

  it("is not begun while one of the timer goes on, nor one of the timer while it does", async () => {
    const does = { reads: true };
    const installation = await polledInstallation(url(), opening, { does });
    const { change, stored, untilFree, untilInstalled, automationId } = installation;
    await change(does, switchedOff);
    const { viaOf } = await apiOn(installation);
    const { log, look, ...polls } = await timedPolls(installation);
    const via = await viaOf({ polls });
    const release = heldReads(installation);
    await pollAutomation(automationId, await requestTo(installation), { via });
    await change(does);
    await untilInstalled();
    look();
    const skipped = { level: "info", msg: "poll skipped", automation: automationId, reason: "busy" };
    await expect.poll(() => log, patience).toEqual([skipped]);
    release();
    await untilFree();
    const undisturbed = { disposition: "admitted", reason: null, started: true };
    expect(await stored()).toEqual([undisturbed]);

    const releaseNext = heldReads(installation);
    await change(does, { interval: 90_000 });
    await untilInstalled();
    look();
    await expect.poll(stored, patience).toHaveLength(2);
    const late = pollAutomation(automationId, await requestTo(installation), { via });
    expect(await refusalOf(late)).toEqual(conflict("automation_busy"));
    releaseNext();
    await untilFree();
    expect(await stored()).toEqual([undisturbed, undisturbed]);
  });

  it("is cancelled by a stop while its source goes on, and stays as it ended by one that comes later", async () => {
    const does = { sends: 1, ends: "throws" } as const;
    const installation = await polledInstallation(url(), opening, { does });
    const { polls, server, untilFree, automationId } = installation;
    const { viaOf } = await apiOn(installation);
    const via = await viaOf({ polls });
    const begin = async () => (await pollAutomation(automationId, await requestTo(installation), { via })).result;
    const stop = (decisionId: string) => stopPoll(decisionId, {}, { via });
    server.present.onSend = () => new Promise(() => undefined);
    const begun = await begin();
    await expect.poll(() => server.calls, patience).toHaveLength(1);
    expect(await stop(begun.decisionId)).toEqual(begun);
    const cancelled = { ...begun, disposition: "cancelled" };
    await expect.poll(() => readPoll(begun.decisionId, { via }), patience).toEqual(cancelled);
    expect(await stop(begun.decisionId)).toEqual(cancelled);
    await untilFree();

    server.present.onSend = () => Promise.resolve();
    const { decisionId } = await begin();
    const failed = { decisionId, automationId, disposition: "failed", reason: "internal" };
    await expect.poll(() => readPoll(decisionId, { via }), patience).toEqual(failed);
    expect(await stop(decisionId)).toEqual(failed);
    expect(await readPoll(decisionId, { via })).toEqual(failed);
    expect(await refusalOf(stop("gone"))).toEqual(missing);
  });
});
