import { rm } from "node:fs/promises";

import { expect, it, vi } from "vitest";

import { commit } from "../../../../../test/git-fixture.js";
import type { EnvelopeBody } from "../../../dist/durable/frames/kinds.js";
import { asAdmin } from "../../support/store/admin.ts";
import {
  admitted,
  deskOf,
  hostedDatabase,
  hostedOutput,
  hostedProcess,
  outline,
  patience,
  recordedStep,
  scriptOf,
  startRun,
  statusOf,
} from "../../support/durable/hosted.ts";
import { credential } from "../../support/durable/hosting.ts";
import { holdLock } from "../../support/durable/lock.ts";
import { preparingHere } from "../../support/durable/started-here.ts";
import { repository } from "../../support/ref-workspace.js";
import { put } from "../../support/server-workspace.js";

const large = "x".repeat(300_000);

/** A root that calls a tool with a large answer, another, and a task, and then one call too many. */
const versionOf = (says: string) => ({
  ...scriptOf(
    "jobs/root",
    `const [{ text }] = (await tools.large({})).content;
    await tools.wait({});
    const step = await tools.step({});
    const over = await tools.step({}).then(() => "answered", () => "refused");
    return { says: ${JSON.stringify(says)}, length: text.length, step: step.says, over };`,
    { large: "desk/large", wait: "desk/wait", step: "jobs/step" },
  ),
  ...scriptOf("jobs/step", `return { says: ${JSON.stringify(says)} };`),
});

it("a run taken up by another process is the one that was admitted, whatever has changed since", async () => {
  const stored = await hostedDatabase();
  const { database } = stored;
  const desk = await deskOf({ large, wait: "waited" });
  const { connections } = desk;
  const workspace = await repository(versionOf("admitted"));
  const run = await admitted(stored, workspace, { connections, limits: { maxToolCalls: 3, maxBytes: 4_000_000 } });
  const server = await hostedProcess(database, { connections });
  desk.hold("list");
  await startRun(server, run);
  await expect.poll(() => desk.entries, patience).toEqual(["list"]);
  await server.kill();
  desk.release("list");

  await put(workspace.root, versionOf("published"));
  const published = { root: workspace.root, head: commit(workspace.root) };
  const later = await admitted(stored, published, { connections });
  await put(workspace.root, versionOf("drafted"));
  await rm(workspace.root, { recursive: true });

  const next = await hostedProcess(database, { connections, isRotated: true });
  const output = { says: "admitted", length: large.length, step: "admitted", over: "refused" };
  await expect(hostedOutput(next, run.id)).resolves.toEqual(output);
  expect(desk.entries.filter(entry => entry !== "list")).toEqual(["large", "wait"]);
  await startRun(next, later);
  await expect(hostedOutput(next, later.id)).resolves.toMatchObject({
    says: "published",
    step: "published",
    over: "answered",
  });
});

const echo = scriptOf("jobs/root", "return { given: input };");
/** Ends as another failure than that of a limit once it begins. */
const failing = scriptOf("jobs/root", 'throw new Error("begun");');

it("a member of the input called maxBytes is no limit, and an input over the limit is recorded", async () => {
  const stored = await hostedDatabase();
  const workspace = await repository(echo);
  // More than the room that a record has beside its values.
  const input = { maxBytes: 1, text: "a".repeat(100_000) };
  const within = await admitted(stored, workspace, { input, limits: { maxBytes: 1_000_000 } });
  const over = await admitted(stored, await repository(failing), { input, limits: { maxBytes: 40 } });
  const server = await hostedProcess(stored.database);
  await startRun(server, within);
  await expect(hostedOutput(server, within.id)).resolves.toEqual({ given: input });
  await startRun(server, over);
  await expect(server.ask("result", over.id)).rejects.toThrow("SafeFailure: limit");
  const open = await recordedStep(stored.database, over.id, 1, { kind: "open", path: "0" });
  expect(open).toMatchObject({ input });
});

const tasks = "quasit_task_revisions";

it("a run waits out a database that does not answer the read of its tasks", async () => {
  const stored = await hostedDatabase();
  const { database } = stored;
  const run = await admitted(stored, await repository(echo));
  const server = await hostedProcess(database, { schedule: { soonMs: [50], slowMs: 200 } });
  const unlock = await holdLock(database, `BEGIN; LOCK TABLE ${tasks}`);
  const waiting = { level: "warn", msg: "run waiting for its stored tasks", code: "stored_tasks_unavailable" };
  const line = JSON.stringify({ ...waiting, runId: run.id }) + "\n";
  try {
    await startRun(server, run);
    await expect.poll(() => server.output(), patience).toContain(line);
  } finally {
    await unlock();
  }
  await expect(hostedOutput(server, run.id)).resolves.toEqual({ given: {} });
  expect(server.output()).toBe(line);
});

/** A root that binds a task and never calls it. */
const binding = {
  ...scriptOf("jobs/root", "return { given: input };", { idle: "jobs/idle" }),
  ...scriptOf("jobs/idle", "return { given: input };"),
};
const otherSource = `UPDATE ${tasks} SET task = replace(task, 'given', '${credential}') WHERE revision = $1`;

it.each([
  { what: "root is gone", change: `DELETE FROM ${tasks} WHERE revision = $1`, index: 0 },
  { what: "root has another source", change: otherSource, index: 0 },
  { what: "uncalled task has another source", change: otherSource, index: 1 },
  { what: "root had another source before it was admitted", change: otherSource, index: 0, isBefore: true },
])("a run whose stored $what ends at once with one line, and another goes on", async ({ change, index, isBefore }) => {
  const stored = await hostedDatabase();
  const { database } = stored;
  const workspace = await repository(binding);
  const first = await admitted(stored, workspace);
  await asAdmin(change, database, [first.body.snapshot.tasks[index]?.revision]);
  const lost = isBefore ? await admitted(stored, workspace) : first;
  const other = await admitted(stored, await repository(scriptOf("jobs/root", "return { other: true };")));
  const server = await hostedProcess(database, { schedule: { soonMs: [600_000], slowMs: 600_000 } });
  await startRun(server, lost);
  await startRun(server, other);
  await expect.poll(() => statusOf(database, lost.id), patience).toBe("ERROR");
  await expect(server.ask("result", lost.id)).rejects.toThrow("SafeFailure: internal");
  await expect(hostedOutput(server, other.id)).resolves.toEqual({ other: true });
  expect(await outline(database, lost.id)).toEqual([]);
  const line = { level: "error", msg: "run not evaluated", runId: lost.id, phase: "preparation", code: "internal" };
  const lines = server.output().match(/^\{.*$/gm);
  expect(lines).toEqual([JSON.stringify(line)]);
  expect(server.output()).not.toContain(credential);
});

/** The test run that this would have been with a model grant for its root of so many requests. */
const granting =
  (maxRequests: number, revision?: string) =>
  (body: EnvelopeBody): EnvelopeBody => {
    const reached = body.snapshot.tasks[0]?.revision ?? "";
    const names = { task: "jobs/root", revision: revision ?? reached, provider: "a", model: "b" };
    const test = { live: [], answers: {}, modelGrants: [{ ...names, maxRequests, maxTokens: 1 }] };
    return { ...body, terms: { ...body.terms, state: "private" }, test };
  };

it("a test run with a model grant is evaluated by the rest of its rules", async () => {
  const stored = await hostedDatabase();
  const run = await admitted(stored, await repository(echo), { change: granting(1) });
  const server = await hostedProcess(stored.database);
  await startRun(server, run);
  await expect(hostedOutput(server, run.id)).resolves.toEqual({ given: {} });
});

it("the rules of a test run are checked before a task is read, which one that has ended never needs", async () => {
  const stored = await hostedDatabase();
  const workspace = await repository(echo);
  const read = vi.fn((revisions: readonly string[]) => stored.revisions.read(revisions));
  const prepare = preparingHere({ revisions: { read } });
  const over = await admitted(stored, workspace, { change: granting(1_000_000) });
  await expect(prepare(over.id, over.sealed)).rejects.toThrow("record_invalid");
  const { id, sealed } = await admitted(stored, workspace, { change: granting(1) });
  await expect(prepare(id, sealed)).resolves.toMatchObject({ envelope: { test: { live: [], answers: {} } } });
  expect(read).not.toHaveBeenCalled();
});

it.each<[string, string, (body: EnvelopeBody) => EnvelopeBody]>([
  ["model grants", "record_invalid", granting(1_000_000)],
  ["granted revisions", "invalid", granting(1, "0".repeat(64))],
  ["tasks", "record_invalid", body => ({ ...body, snapshot: { tasks: [...body.snapshot.tasks].reverse() } })],
  ["terms", "record_invalid", body => ({ ...body, terms: { ...body.terms, grants: [] } })],
])("an envelope whose %s are not of its run ends the run as %s before it begins", async (_, code, change) => {
  const stored = await hostedDatabase();
  const desk = await deskOf({ large: "", wait: "" });
  const { connections } = desk;
  const run = await admitted(stored, await repository(versionOf("admitted")), { connections, change });
  const server = await hostedProcess(stored.database, { connections });
  await startRun(server, run);
  await expect(server.ask("result", run.id)).rejects.toThrow(`SafeFailure: ${code}`);
  expect(server.output()).toContain(`"phase":"preparation","code":"${code}"`);
  expect(await outline(stored.database, run.id)).toEqual([]);
  expect(desk.entries).toEqual([]);
});

it("a test run is answered by its plan and changes nothing of the server's", async () => {
  const stored = await hostedDatabase();
  const desk = await deskOf({ large: "real" });
  const { connections } = desk;
  const root = scriptOf("jobs/root", "return { answer: await tools.large({}) };", { large: "desk/large" });
  const answer = { content: [{ type: "text", text: "planned" }] };
  const test = { answers: { "desk/large": [{ output: answer }] } };
  const run = await admitted(stored, await repository(root), { connections, test });
  const server = await hostedProcess(stored.database, { connections });
  await startRun(server, run);
  await expect(hostedOutput(server, run.id)).resolves.toEqual({ answer });
  expect(desk.entries).toEqual(["list"]);
});
