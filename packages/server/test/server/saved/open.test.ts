import { setTimeout as sleep } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import {
  checkTest,
  listActivations,
  readDraftCheck,
  readLiveSettings,
  readTestResult,
  readWorkspace,
  requestRun,
} from "@quasit/api/internal";

import type { Queryable } from "../../../dist/store/queryable.js";
import type { SavedServerConfig } from "../../../dist/server/saved/config.js";
import { contextsOf } from "../../../dist/server/saved/context.js";
import { durableProcess } from "../../support/durable/child.ts";
import { createTask } from "../../support/durable/saves.js";
import { sessions } from "../../support/durable/sessions.js";
import { fakeKey } from "../../support/fake-key.js";
import { refusalOf, there } from "../../support/saved/api.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { changed, published, saved, started, startRequest } from "../../support/saved/commands.js";
import { token } from "../../support/saved/operations.js";
import { mailServer } from "../../support/saved/run-host.js";
import {
  asOfEarlierRelease,
  endLockSession,
  endOf,
  openedServer,
  ownDatabase,
  placesOfRuns,
  quietInference,
} from "../../support/server/saved.js";

vi.setConfig({ testTimeout: 60_000 });

const calling = (tool: string) => `import type { Context } from "./types.js";
export default async (input: any, { tools }: Context) => ({ got: await tools.${tool}(input) });
`;
/** Goes on until it is stopped. */
const sending = createTask(
  "sending",
  `import type { Context } from "./types.js";
export default async (input: any, { tools }: Context): Promise<any> => {
  for (;;) {
    await tools.send(input);
  }
};
`,
  [{ alias: "send", select: "mail/send" }],
);
/** What a schedule can start. */
const timed = {
  ...createTask("timed", "export default () => ({});\n"),
  inputSchemaText: '{"type":"object","properties":{"items":{"type":"array"}}}',
};
const tasks = [
  createTask("letter", calling("send"), [{ alias: "send", select: "mail/send" }]),
  createTask("errand", calling("letter"), [{ alias: "letter", select: "letter" }]),
];

const textOf = (value: object) => JSON.stringify(value);
/** What `letter` is to do, without a letter that is sent. */
const recorded = {
  ...{ op: "createCase", taskName: "letter", name: "sends", inputText: textOf({ to: "nobody" }) },
  expectedOutputText: textOf({ got: { got: "recorded" } }),
  fixtures: [
    {
      ...{ kind: "recorded", select: "mail/send" },
      inputText: textOf({ to: "nobody" }),
      outputText: textOf({ got: "recorded" }),
    },
  ],
};

const mailAt = (url: string) => ({
  ...{ op: "setConnection", name: "mail", driver: "mcp", address: url, tools: ["send"] },
  auth: { header: "authorization", secret: "token", account: "the team" },
});
const notesAt = (url: string) => ({
  ...{ op: "setConnection", name: "notes", driver: "mcp", address: url, auth: null, tools: "all" },
});

/** What an installation has of its own, which no later opening makes again, and how often it was taken over. */
async function installed(db: Queryable) {
  const { rows } = await db.query(
    `SELECT installation_id AS installation, live_activation AS live, draft_snapshot AS draft,
      owner_generation::int AS owner, (SELECT count(*) FROM quasit_activation) AS activations,
      (SELECT count(*) FROM quasit_validation) AS checks FROM quasit_workspace`,
  );
  return rows as { readonly live: string; readonly owner: number }[];
}

it("saves, checks, publishes and runs tasks, and goes on with all of it once it is opened again", async () => {
  const { url, db } = await ownDatabase();
  const mail = await mailServer();
  const first = await openedServer(url);
  await changed(first.via, [mailAt(mail.url), token]);
  await mail.listed;
  const draft = await saved(first.via, [...tasks, recorded]);
  const idOf = (name: string) => there(draft.tasks.find(({ taskId }) => taskId === taskIdOf(name))).taskId;
  const { caseId } = there(draft.cases[0]);
  const given = { root: idOf("letter"), may: { live: [], modelGrants: [] }, given: { caseId } };
  const test = { snapshotId: draft.draftId, ...given };
  const { validationId } = there((await checkTest(test, first)).validation);
  const tested = await started(first.via, { kind: "test", validationId, ...test });
  await vi.waitFor(async () => {
    expect(await readTestResult(tested, first)).toMatchObject({ state: "judged", verdict: "passed" });
  }, 20_000);
  // By the result of the case, without which the review is not finished.
  await published(first.via, [caseId]);
  const taskId = idOf("errand");
  const input = { to: "someone" };
  const sent = { got: { got: { got: input } } };
  expect(await endOf(url, await started(first.via, { kind: "task", taskId, input }))).toMatchObject({
    ...{ status: "SUCCESS", root: { status: "succeeded", output: sent } },
  });
  expect(mail.calls).toEqual([{ input, credential: token.value }]);

  const held = Promise.withResolvers<undefined>();
  const arrived = Promise.withResolvers<undefined>();
  mail.meanwhile(() => {
    arrived.resolve(undefined);
    return held.promise;
  });
  const cutOff = await started(first.via, { kind: "task", taskId, input: { cut: "off" } });
  await arrived.promise;
  const closing = first.server.close();
  const closesAt = performance.now();
  void first.server.close();
  await closing;
  expect(performance.now() - closesAt, "the second close leaves no grace").toBeLessThan(15_000);
  // As the end of its process does, for which a server that left a run keeps the lock.
  expect((await db.query(endLockSession)).rowCount).toBe(1);
  await first.told({ level: "error", msg: "database lost" });
  held.resolve(undefined);
  const [before] = await installed(db);

  const second = await openedServer(url);
  expect(await installed(db)).toEqual([{ ...before, owner: 2 }]);
  expect(await endOf(url, cutOff)).toEqual({ status: "ERROR", root: undefined });
  const again = await started(second.via, { kind: "task", taskId, input });
  await second.server.close();
  const third = await openedServer(url);
  expect(await endOf(url, again)).toMatchObject({ status: "SUCCESS", root: { output: sent } });
  expect(mail.calls.map(({ input: got }) => got)).toEqual([input, { cut: "off" }, input]);
  expect((await readWorkspace({ via: third.via })).heads.liveId).toBe(before?.live);
  expect([...first.log, ...second.log, ...third.log]).toMatchObject([
    { msg: "database lost" },
    { msg: "run interrupted", runId: cutOff },
    { msg: "failure decided", runId: cutOff, suppression: "disabled" },
  ]);
});

it("opens whatever is wrong with what is stored, and tells it", async () => {
  const { url, db } = await ownDatabase();
  const mail = await mailServer();
  const notes = await mailServer();
  const first = await openedServer(url);
  const nowhere = mailAt("http://127.0.0.1:9/mcp");
  const spare = { ...nowhere, name: "spare", auth: { ...nowhere.auth, secret: "spare" } };
  const changes = [mailAt(mail.url), token, notesAt(notes.url), spare, { ...token, name: "spare" }];
  const { created } = (await changed(first.via, changes)).result;
  await Promise.all([mail.listed, notes.listed]);
  await changed(first.via, [{ op: "deleteSecret", name: "spare" }]);
  const draft = await saved(first.via, tasks);
  await published(first.via);
  await first.server.close();
  // So that its tasks are prepared and checked again.
  await db.query("UPDATE quasit_task_outcome SET abi = 'of an earlier release'");
  await notes.stop();

  const { via, told, server, log } = await openedServer(url, { secretKey: fakeKey(8) });
  expect(server.runs.status).toBe("running");
  const [mailId, , notesId, spareId] = created;
  const [letter] = draft.tasks.filter(({ taskId }) => taskId === taskIdOf("letter"));
  await told({ level: "error", msg: "connection not built", connectionId: mailId });
  await told({ level: "error", msg: "tools not listed", connectionId: notesId, code: "unreachable" });
  await told({ level: "error", msg: "live task refused", taskId: there(letter).taskId });
  expect(spareId).toBeDefined();
  expect(log.filter(({ connectionId }) => connectionId === spareId)).toEqual([]);
  const { installation } = await readLiveSettings({ via });
  expect(installation.unbuilt).toMatchObject([{ connectionId: mailId }]);
  const start = { kind: "task", taskId: there(letter).taskId, input: {} } as const;
  expect(await refusalOf(started(via, start))).toEqual({ status: 503, code: "unavailable" });
});

const failures = [
  { when: "from the start", answered: 0, code: "unverified_task" },
  { when: "after one answer", answered: 1, code: "unacknowledged_edge" },
];

it.each(failures)("has live tasks run again after a tool server failed $when", async ({ answered, code }) => {
  const { url, db } = await ownDatabase();
  const mail = await mailServer();
  const first = await openedServer(url);
  await changed(first.via, [mailAt(mail.url), token]);
  await mail.listed;
  const draft = await saved(first.via, tasks);
  await published(first.via);
  await first.server.close();
  await asOfEarlierRelease(db);
  let asked = 0;
  mail.present.onList = () => ((asked += 1) > answered ? Promise.reject(new Error("Not now")) : Promise.resolve());

  const { via, told } = await openedServer(url);
  await told({ level: "error", msg: "live task refused", code });
  mail.present.onList = () => Promise.resolve();
  await told({ level: "info", msg: "live tasks checked again" }, 40_000);
  const { taskId } = there(draft.tasks.find(({ taskId }) => taskId === taskIdOf("letter")));
  const run = await started(via, { kind: "task", taskId, input: { to: "someone" } });
  expect(await endOf(url, run)).toMatchObject({ status: "SUCCESS" });
  expect(mail.calls).toHaveLength(1);
});

it("tells by the workspace whether it carries out runs, and why not", async () => {
  const { url, database } = await ownDatabase();
  const first = await openedServer(url);
  expect((await readWorkspace({ via: first.via })).runs).toEqual({ state: "running" });
  await first.server.close();
  for (let failed = 0; failed < 2; failed++) {
    const killed = durableProcess();
    await killed.ask("reopen", database);
    await killed.kill();
  }
  const { via } = await openedServer(url);
  expect((await readWorkspace({ via })).runs).toEqual({ state: "held", reason: "failed_launches" });
});

it("answers reads and repairs while the runs are held, and starts none", async () => {
  const { url, db } = await ownDatabase();
  const first = await openedServer(url);
  const edits = [createTask("plain", "export default () => ({});\n")];
  const draft = await saved(first.via, edits);
  await published(first.via);
  await first.server.close();

  const { server, via, told } = await openedServer(url, { hold: true });
  expect(server.runs).toEqual({ status: "held", reason: "requested", runs: [] });
  expect((await readWorkspace({ via })).runs).toEqual({ state: "held", reason: "requested" });
  await told({ level: "warn", msg: "runs held", reason: "requested", runs: 0 });
  const { taskId, versionId } = there(draft.tasks[0]);
  const start = { kind: "task", taskId, input: {} } as const;
  expect(await refusalOf(started(via, start))).toEqual({ status: 503, code: "unavailable" });
  expect((await db.query("SELECT FROM quasit_run_admission")).rowCount).toBe(0);
  await saved(via, [{ op: "editTask", taskId, description: "Repaired" }], [{ taskId, versionId }]);
  await published(via);
  expect((await listActivations({}, { via })).activations).toHaveLength(3);
});

it("starts nothing once the lock is lost, and ends what goes on, also what a silent server is asked", async () => {
  const { url, db, database } = await ownDatabase();
  const mail = await mailServer();
  const notes = await mailServer();
  const inference = quietInference();
  const { server, via, log } = await openedServer(url, { inference: () => Promise.resolve(inference) });
  await changed(via, [mailAt(mail.url), token, notesAt(notes.url)]);
  await Promise.all([mail.listed, notes.listed]);
  const draft = await saved(via, [sending]);
  await published(via);
  const { taskId } = there(draft.tasks[0]);
  // What follows the opening, the settings and the publication asks for the tools right after this.
  await vi.waitFor(() => {
    expect(inference.setMaxSessions).toHaveBeenCalledTimes(3);
  }, 10_000);
  mail.present.onSend = () => sleep(200);
  const senders = () => new Set(mail.calls.map(({ input }) => input.run));
  const runs = Array.from({ length: placesOfRuns + 1 }, (_, run) => run);
  for (const run of runs) {
    await started(via, { kind: "task", taskId, input: { run } });
  }
  await vi.waitFor(() => {
    expect(senders().size).toBe(placesOfRuns);
  }, 10_000);
  // Only the check of the draft asks it, so that nothing else waits for it.
  const silent = Promise.withResolvers<undefined>();
  notes.present.onList = () => {
    silent.resolve(undefined);
    return new Promise(() => undefined);
  };
  await saved(via, [createTask("noting", calling("send"), [{ alias: "send", select: "notes/send" }])]);
  await silent.promise;
  const request = await startRequest(via, { kind: "task", taskId, input: {} });

  expect((await db.query(endLockSession)).rowCount).toBe(1);
  await server.lost;
  const sent = mail.calls.length;
  expect(await refusalOf(requestRun(request, { via }))).toEqual({ status: 503, code: "unavailable" });
  await vi.waitFor(async () => {
    expect(await sessions(database)).toBe(0);
  }, 5_000);
  // What was on its way when the lock went can still arrive.
  expect(mail.calls.length - sent).toBeLessThanOrEqual(placesOfRuns);
  expect(senders().size, "the last one waits").toBe(placesOfRuns);
  expect((await db.query("SELECT FROM quasit_run_admission")).rowCount).toBe(runs.length);
  expect(log).toEqual([{ level: "error", msg: "database lost" }]);
});

it("does what the checker is needed for in turns, and follows the settings", async () => {
  const { url } = await ownDatabase();
  const inference = quietInference();
  const { server, via, log } = await openedServer(url, { inference: () => Promise.resolve(inference) });
  const draft = await saved(via, [timed]);
  await published(via);
  const { taskId } = there(draft.tasks[0]);
  await saved(
    via,
    Array.from({ length: 20 }, (_, index) => createTask(`other${String(index)}`, "export default () => ({});\n")),
  );
  const producer = { kind: "schedule", cron: "0 8 * * *" };
  await changed(via, [
    { op: "setAutomation", name: "daily", enabled: true, taskId, producer },
    { op: "setServer", limits: {}, captureConversation: false, maxSessions: 3, failureTaskId: null },
  ]);
  await vi.waitFor(() => {
    expect(inference.setMaxSessions).toHaveBeenLastCalledWith(3);
  }, 20_000);
  await vi.waitFor(async () => {
    const { heads, pending, last } = await readDraftCheck({ via });
    expect([pending, last?.scope.snapshotId]).toEqual([undefined, heads.draftId]);
  }, 20_000);
  expect(log).toEqual([]);
  await server.close();
  const { versions, open, close } = quietInference();
  const fixed = vi.fn<SavedServerConfig["inference"]>(() => Promise.resolve({ versions, open, close }));
  await openedServer(url, { inference: fixed });
  expect(fixed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ maxSessions: 3 }));
});

it("counts every secret that is set, replaced or deleted among what checks go by", async () => {
  const { url, db } = await ownDatabase();
  const { via } = await openedServer(url);
  const { ofLive } = contextsOf({ generationOf: () => "" });
  const counted = async () => (await ofLive(db, { kind: "save" })).generations.credentials;
  const seen = [await counted()];
  for (const changes of [[mailAt("http://127.0.0.1:9/mcp"), token], [token], [{ op: "deleteSecret", name: "token" }]]) {
    await changed(via, changes);
    seen.push(await counted());
  }
  expect(new Set(seen).size).toBe(4);
});
