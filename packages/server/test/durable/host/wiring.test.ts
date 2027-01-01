import { expect, it } from "vitest";

import { codes, limitsFor, QuasitError } from "@quasit/core";

import { outputOf } from "../../support/durable/evaluated.ts";
import {
  admitted,
  deskOf,
  hostedDatabase,
  hostedOutput,
  hostedProcess,
  scriptOf,
  startRun,
} from "../../support/durable/hosted.ts";
import { soon } from "../../support/durable/sending.ts";
import { preparingHere, startHere } from "../../support/durable/started-here.ts";
import { durableTest } from "../../support/durable/test.ts";
import { repository } from "../../support/ref-workspace.js";

const inNotes = "with: { namespace: notes }";
const caught = `const end = (call: Promise<unknown>) => call.catch(() => "refused");`;

it("a test run reaches no source and no value of the server", async () => {
  const stored = await hostedDatabase();
  await stored.keyValues.set("notes", "one", "kept");
  const desk = await deskOf({ planned: "real", other: "real" });
  const { connections } = desk;
  const root = scriptOf(
    "jobs/root",
    `${caught}
    const planned = await end(tools.planned({}));
    return { planned, other: await end(tools.other({})), value: await end(tools.value({ key: "one" })) };`,
    { planned: "desk/planned", other: "desk/other", value: ["kv/get", inNotes] },
  );
  const planned = { content: [{ type: "text", text: "planned" }] };
  const test = { answers: { "desk/planned": [{ output: planned }] }, live: ["kv/get"] };
  const run = await admitted(stored, await repository(root), { connections, test });
  const server = await hostedProcess(stored.database, { connections });
  await startRun(server, run);
  await expect(hostedOutput(server, run.id)).resolves.toEqual({ planned, other: "refused", value: { found: false } });
  expect(desk.entries).toEqual([]);
});

it("a test run whose plan makes a tool of a source live fails without asking the source", async () => {
  const stored = await hostedDatabase();
  const desk = await deskOf({ live: "real" });
  const { connections } = desk;
  const root = scriptOf("jobs/root", "return await tools.live({});", { live: "desk/live" });
  const run = await admitted(stored, await repository(root), { connections, test: { live: ["desk/live"] } });
  const server = await hostedProcess(stored.database, { connections });
  await startRun(server, run);
  await expect(hostedOutput(server, run.id)).rejects.toThrow("SafeFailure: unavailable");
  expect(desk.entries).toEqual([]);
});

it("a run reads the server's values, by what the server's policy grants when it does", async () => {
  const stored = await hostedDatabase();
  await stored.keyValues.set("notes", "one", "kept");
  const root = scriptOf(
    "jobs/root",
    `${caught}\nreturn { value: await end(tools.value({ key: "one" })), list: await end(tools.list({})) };`,
    { value: ["kv/get", inNotes], list: ["kv/list", inNotes] },
  );
  const run = await admitted(stored, await repository(root));
  expect(run.body.terms.grants.map(({ allowed }) => allowed)).toEqual([true, true]);
  const server = await hostedProcess(stored.database, { refuses: "kv/list" });
  await startRun(server, run);
  const output = { value: { found: true, value: "kept" }, list: "refused" };
  await expect(hostedOutput(server, run.id)).resolves.toEqual(output);
});

const limits = {
  timeoutMs: 1_800_001,
  maxDepth: 17,
  maxConcurrency: 7,
  maxToolCalls: 99_999,
  maxModelRequests: 10_001,
  maxTokens: 99_999_999,
  maxBytes: 67_108_863,
};

it("a run is prepared with all the limits of its envelope, over and under core's own", async () => {
  const stored = await hostedDatabase();
  const run = await admitted(stored, await repository(scriptOf("jobs/root", "return {};")), { limits });
  const { envelope } = await preparingHere(stored)(run.id, run.sealed);
  expect(await envelope({ ...soon, closing: new AbortController().signal })).toMatchObject({ limits });
  for (const [name, own] of Object.entries(limitsFor())) {
    expect(limits).not.toHaveProperty(name, own);
  }
});

/** A root over a chain of this many tasks, each of which calls the next and answers how many levels were reached. */
function chainOf(length: number) {
  const nameOf = (level: number) => (level === 0 ? "jobs/root" : `jobs/level-${String(level)}`);
  const body = "return { levels: 1 + (await tools.next({}).then(({ levels }: any) => levels, () => 0)) };";
  const files = Array.from({ length }, (_, level) => scriptOf(nameOf(level), body, { next: nameOf(level + 1) }));
  return Object.assign(scriptOf(nameOf(length), "return { levels: 1 };"), ...files) as Record<string, string>;
}

it("a run goes as deep as its envelope lets it, over and under core's own limit", async () => {
  const stored = await hostedDatabase();
  const deeper = limitsFor().maxDepth + 2;
  const workspace = await repository(chainOf(deeper + 1));
  const server = await hostedProcess(stored.database);
  for (const maxDepth of [2, deeper]) {
    const run = await admitted(stored, workspace, { limits: { maxDepth } });
    await startRun(server, run);
    await expect(hostedOutput(server, run.id)).resolves.toEqual({ levels: 1 + maxDepth });
  }
});

it("a run whose envelope gives it no time asks no source for its tools", async () => {
  const stored = await hostedDatabase();
  const desk = await deskOf({ first: "1" });
  const { connections } = desk;
  const root = scriptOf("jobs/root", "return await tools.first({});", { first: "desk/first" });
  const run = await admitted(stored, await repository(root), { connections, limits: { timeoutMs: 0 } });
  const server = await hostedProcess(stored.database, { connections });
  await startRun(server, run);
  await expect(server.ask("result", run.id)).rejects.toThrow("SafeFailure");
  expect(desk.entries).toEqual([]);
});

durableTest("a run pauses between the reads of its tasks as the schedule says", async ({ durable }) => {
  const stored = await hostedDatabase();
  const run = await admitted(stored, await repository(scriptOf("jobs/root", "return { read: true };")));
  const reads: number[] = [];
  const read = (revisions: readonly string[]) => {
    reads.push(performance.now());
    const lost = new QuasitError(codes.unavailable, "lost", { cause: new Error("Connection terminated") });
    return reads.length < 4 ? Promise.reject(lost) : stored.revisions.read(revisions);
  };
  await startHere(durable, run, { revisions: { read } }, { soonMs: [600], slowMs: 2_000 });
  const output = await outputOf(run.id, await durable.runs().result(run.id));
  expect(output).toEqual({ read: true });
  const [soon = 0, ...slow] = reads.slice(1).map((at, index) => at - (reads[index] ?? at));
  // A timer can be a millisecond early. The slow pauses are at least half as long as the schedule says.
  expect(soon).toBeGreaterThan(590);
  expect(slow).toHaveLength(2);
  expect(Math.min(...slow)).toBeGreaterThan(990);
});
