import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import { readSavedAutomationStates, requestRun } from "@quasit/api/internal";

import { polledAutomation } from "../../../dist/saved/polls/polled.js";
import { encodeCursor } from "../../../dist/store/polls/encoded.js";
import { reservePoll } from "../../../dist/store/polls/reserve.js";
import type { SavedServices } from "../../../src/api/saved/services.js";
import { gateIds } from "../../../src/saved/activate/decide/gates.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { readHeads } from "../../../src/store/saved/draft/heads.js";
import { decisions } from "../../support/durable/decisions.js";
import { completed as completedSave, createTask } from "../../support/durable/saves.js";
import { answered, apiOfStarts, apiOn, refusalOf, there, watchedLogs } from "../../support/saved/api.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { scheduledRun } from "../../support/saved/occupying.js";
import { completed, mail } from "../../support/saved/operations.js";
import { polledInstallation, runIdOf } from "../../support/saved/polling.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const day = 86_400_000;
const never = () => Promise.resolve(false);
const aNumber = expect.any(Number) as number;
const streamParts = ["account", "destination", "sourceClosureDigest", "format", "contract", "settingsDigest"];

withPostgres("the state of saved automations", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /**
   * A ready, a blocked and an occupied automation with a schedule, and then with a source, in the order of their IDs.
   */
  async function installation() {
    const workspace = await apiOfStarts(url(), opening);
    const { change, installed, installing, mailId, pool, requesting, taskOf, automationId: scheduled } = workspace;
    const made = { op: "setAutomation", enabled: true, input: {}, overlap: false };
    const schedule = { kind: "schedule", cron: "0 8 * * *", timezone: "UTC" };
    const source = { kind: "poll", taskId: taskOf("letters"), everyMs: 60_000, settings: {} };
    const runId = await scheduledRun(workspace, "letters");
    const ids = await installing(
      { ...made, name: "s1", taskId: taskOf("letters"), producer: schedule },
      { ...made, name: "s2", taskId: taskOf("greet"), producer: schedule },
      { ...made, name: "p1", taskId: taskOf("letters"), producer: source },
      { ...made, name: "p2", taskId: taskOf("greet"), producer: source },
      { ...made, name: "p3", taskId: taskOf("letters"), producer: source },
    );
    completed(await change([{ ...mail, connectionId: mailId, tools: [] }], "restrict"));
    await installed();
    const [ready, blocked, polled, unpolled, goingOn] = ids.map(there) as [string, string, string, string, string];
    await pool.query("UPDATE quasit_workflow_guard SET effective_at = 'infinity' WHERE workflow_id = $1", [blocked]);
    const pollId = randomUUID();
    const automation = polledAutomation(requesting, goingOn);
    const origin = { kind: "timer", timerGeneration: 1n } as const;
    const asked = { decisionId: pollId, automationId: goingOn, actionGeneration: 1n, origin };
    const reserved = await requesting.transact(({ db }) => reservePoll(db, asked, automation.presentOpen));
    expect(reserved).toMatchObject({ state: "reserved" });
    return { ...workspace, ids: { scheduled, ready, blocked, polled, unpolled, goingOn }, runId, pollId };
  }

  it("tells of a schedule and of a source what is ready, blocked and occupied", async () => {
    const { via, pool, ids, runId, pollId, mailId } = await installation();
    const first = Math.ceil((Date.now() - day / 3) / day) * day + day / 3;
    const next = [0, 1, 2].map(days => ({ at: first + days * day }));
    const { activationId, automations } = await readSavedAutomationStates({ via });
    const told = new Map(automations.map(({ automationId, ...one }) => [automationId, one]));
    const free = { enabled: true, actionGeneration: "1", timerGeneration: "1", omitted: 0 };
    const ready = { ...free, isReady: true, blockers: [] };
    const noGrant = { code: "no_grant", kind: "connection", id: mailId, tool: "send" };
    // To take the grant away changed what it does.
    const blocked = { ...free, actionGeneration: "2", isReady: false, blockers: [noGrant] };
    const source = { everyMs: 60_000, cursor: { state: "none" } };
    const last = { slot: aNumber, decidedAt: aNumber, disposition: "admitted", runId };
    expect(activationId).toBe((await readHeads(pool)).liveId);
    expect(Object.fromEntries(told)).toEqual({
      [ids.scheduled]: {
        ...{
          ...ready,
          actionGeneration: "2",
          timerGeneration: "2",
          occupiedBy: { phase: "queued", since: aNumber, runId },
        },
        schedule: { last, next },
      },
      [ids.ready]: { ...ready, schedule: { next } },
      [ids.blocked]: {
        ...{ ...blocked, schedule: { next: next.map(slot => ({ ...slot, suppressedBy: "not_in_effect" })) } },
      },
      [ids.polled]: { ...ready, source },
      [ids.unpolled]: { ...blocked, source },
      [ids.goingOn]: {
        ...{ ...ready, occupiedBy: { phase: "poll", since: aNumber, pollId } },
        source: { ...source, current: { pollId, disposition: "running" } },
      },
    });
  });

  it("looks at no other automation once the caller has left", async () => {
    const { appWith, ids, requesting } = await installation();
    const leaving = new AbortController();
    const gatesOfAutomations = new Set(Object.values(ids).map(gateIds.automation));
    const asked = new Set<string>();
    const prepare: typeof requesting.gates.prepare = gates => {
      leaving.abort();
      gates.filter(gate => gatesOfAutomations.has(gate)).forEach(gate => asked.add(gate));
      return requesting.gates.prepare(gates);
    };
    const app = appWith({ starting: { ...requesting, gates: { ...requesting.gates, prepare } } });
    await answered(app, "/v2/automations/state", { signal: leaving.signal });
    // What was begun goes on for a while after the answer.
    await setTimeout(100);
    expect(asked.size).toBe(1);
  });

  it("is of one moment although another activation goes live while it is read", async () => {
    const { installing, pool, services, viaOf, automationId } = await apiOfStarts(url(), opening);
    const before = (await readHeads(pool)).liveId;
    const change = vi.fn(() => installing({ op: "switchAutomation", automationId, enabled: false }));
    const readView: SavedServices["readView"] = read =>
      services.readView(db => {
        const query: Queryable["query"] = async (text, values) => {
          // What is live is known by then, and nothing else.
          if (text.includes("FROM quasit_activation") && change.mock.calls.length === 0) {
            await change();
          }
          return db.query(text, values);
        };
        return read({ query });
      });
    const { activationId, automations } = await readSavedAutomationStates({ via: await viaOf({ readView }) });
    expect(change).toHaveBeenCalledOnce();
    expect((await readHeads(pool)).liveId).not.toBe(before);
    expect(activationId).toBe(before);
    expect(automations).toMatchObject([{ automationId, enabled: true, timerGeneration: "1" }]);
  });

  it("finds an input that every slot or every poll would be refused for", async () => {
    const workspace = await apiOfStarts(url(), opening);
    const { installing, proven, publish, save, stamp, taskOf, via } = workspace;
    const taking = (input: object) => ({ inputSchemaText: JSON.stringify({ type: "object", properties: input }) });
    const returning = { outputSchemaText: '{"type":"object","properties":{"items":{"type":"array"}}}' };
    const source = "export default () => ({ items: [] });\n";
    const box = { type: "object", properties: { box: { type: "number" } }, required: ["box"] };
    const names = {
      ...createTask("names", source),
      ...taking({ items: { type: "array", items: { type: "string" } } }),
    };
    const slot = { type: "object", properties: { scheduledAt: { type: "string", pattern: "^20" } } };
    const dated = { ...createTask("dated", source), ...taking({ items: { type: "array", items: slot } }) };
    const picky = { ...createTask("picky", source), ...taking({ settings: box }), ...returning };
    const { result } = completedSave(await save({ edits: [names, dated, picky] }));
    await publish(await proven(undefined, result.draftId));
    const idOf = (name: string) => there(result.tasks.find(({ taskId }) => taskId === taskIdOf(name))).taskId;
    const made = { op: "setAutomation", enabled: true, input: {}, overlap: false };
    const schedule = { kind: "schedule", cron: "0 8 * * *", timezone: "UTC" };
    const polling = { kind: "poll", taskId: idOf("picky"), everyMs: 60_000 };
    const [named = "", yearly, unset, set] = await installing(
      { ...made, name: "named", taskId: idOf("names"), producer: schedule },
      { ...made, name: "yearly", taskId: idOf("dated"), producer: schedule },
      { ...made, name: "unset", taskId: taskOf("letters"), producer: { ...polling, settings: {} } },
      { ...made, name: "set", taskId: taskOf("letters"), producer: { ...polling, settings: { box: 1 } } },
    );
    const { automations } = await readSavedAutomationStates({ via });
    const blockers = new Map(automations.map(one => [one.automationId, one.blockers]));
    const refused = (name: string) => [{ code: "input_refused", kind: "task", id: idOf(name) }];
    const found = [named, yearly, unset, set].map(id => blockers.get(there(id)));
    expect(found).toEqual([refused("names"), [], refused("picky"), []]);
    const starting = requestRun({ ...(await stamp()), start: { kind: "automation", automationId: named } }, { via });
    expect(await refusalOf(starting)).toMatchObject({ refusals: blockers.get(named) });
  });

  it("shows a changed cursor to an operator, its parts to a reader, and what it holds to nobody", async () => {
    const workspace = await polledInstallation(url(), opening);
    const { change, connection, operate, polled, pool, untilFree, untilInstalled, automationId } = workspace;
    const { services, viaOf } = await apiOn(workspace);
    const seenBy = async (others: Partial<SavedServices> = {}) => {
      const { automations } = await readSavedAutomationStates({ via: await viaOf(others) });
      return there(automations[0]);
    };
    const reader = { operating: { ...services.operating, mayOperate: never } };
    const endLogs = watchedLogs();
    await untilInstalled();
    const runId = runIdOf(await polled());
    await untilFree();
    await pool.query("UPDATE quasit_cursor SET cursor = $1", [encodeCursor("sentinel of the cursor")]);
    // As if a clock that was ahead had stored it.
    await pool.query("UPDATE quasit_poll_attempt SET reserved_at = reserved_at + 3600000");
    const bound = await seenBy();
    expect(bound.source).toMatchObject({ last: { disposition: "admitted", runId }, cursor: { state: "bound" } });
    const shut = { ...workspace.requesting, gates: { prepare: () => undefined, isAbsent: () => true } };
    const problems = [{ connectionId: workspace.mailId, code: "connection_refused" }];
    const live = { ...services.live, state: () => ({ isUnread: false, problems }) };
    expect((await seenBy({ starting: shut, live })).blockers).toEqual([
      { code: "closed", kind: "automation", id: automationId },
      { code: "connection_refused", kind: "connection", id: workspace.mailId },
    ]);
    await change({ sends: 1 });
    // As if the run still went on.
    await pool.query("UPDATE quasit_workflow_occupancy SET end_at = NULL WHERE phase = 'running'");
    const changed = { state: "changed", changed: ["settingsDigest"], requires: "choice" };
    const evidence = Object.fromEntries(streamParts.map(part => [part, expect.any(String) as string]));
    const stream = { ...evidence, automationId, sourceId: workspace.taskOf("watch") };
    const answers = [await seenBy(), await seenBy(reader)];
    const observed = {
      ...{ live: (await readHeads(pool)).liveId, actionGeneration: "4", cursorRevision: "1" },
      ...{ savedStream: stream, currentStream: stream },
    };
    expect(answers.map(({ source, occupiedBy }) => [source?.cursor, occupiedBy?.runId, source?.last?.runId])).toEqual([
      [{ ...changed, observed }, runId, runId],
      [changed, runId, runId],
    ]);
    completed(await operate([{ ...connection, tools: [] }], "restrict"));
    const unproven = await seenBy();
    expect(unproven.source?.cursor).toEqual({ state: "unproven", missing: streamParts });
    expect(JSON.stringify([bound, answers, unproven, endLogs()])).not.toContain("sentinel");
  });
});
