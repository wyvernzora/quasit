import { expect, it } from "vitest";

import { type Json, limitsFor } from "@quasit/core";

import { storedTool } from "../../../dist/durable/admission/terms.js";
import type { EnvelopeBody } from "../../../dist/durable/frames/kinds.js";
import { asAdmin } from "../../support/store/admin.ts";
import { toolOf } from "../../support/durable/graph.ts";
import {
  admitted,
  hostedDatabase,
  hostedOutput,
  outline,
  patience,
  recordedStep,
  scriptOf,
} from "../../support/durable/hosted.ts";
import { waitingWith } from "../../support/durable/local-changes.ts";
import { createWriteTables, dispatched, revoke, written } from "../../support/durable/local-writes.ts";
import type { Opening } from "../../support/durable/local-writes-host.ts";
import { localWritesProcess } from "../../support/durable/local-writes-process.ts";
import { holdLock } from "../../support/durable/lock.ts";
import { repository } from "../../support/ref-workspace.js";

const inNotes = "with: { namespace: notes }";
const caught = `const caught = (call: Promise<unknown>) => call.catch(({ code }: any) => code);`;

type Given = NonNullable<Parameters<typeof admitted>[2]>;

/** Start a run of these tasks on a host of its own. */
async function started(files: Record<string, string>, given: Given = {}, options: Opening = {}) {
  const { database, revisions, keyValues } = await hostedDatabase();
  await createWriteTables(database);
  const run = await admitted({ revisions }, await repository(files), given);
  const host = await localWritesProcess(database, options);
  await host.start(run);
  const output = () => hostedOutput({ ask: () => host.result(run.id) } as never, run.id);
  return { database, keyValues, id: run.id, host, output };
}

/** Adds its number to what the entry holds, ten times that. The lower its number, the longer it takes to get to it. */
const step = scriptOf(
  "jobs/step",
  `for (let turn = 0; turn < 3_000_000 / input.n ** 3; turn += 1) { Math.sqrt(turn); }
  const { value = 0 } = await tools.get({ key: "sum" });
  await tools.set({ key: "sum", value: value * 10 + input.n });
  return { saw: value };`,
  { get: ["kv/get", inNotes], set: ["kv/set", inNotes] },
);

const racing = {
  ...scriptOf(
    "jobs/root",
    `${caught}
    const calls = [
      tools.set({ key: "one", value: 1 }), tools.get({ key: "one" }), tools.delete({ key: "one" }),
      tools.get({ key: "one" }), tools.step({ n: 1 }), tools.step({ n: 2 }), tools.step({ n: 3 }),
      tools.set({ key: "one", value: 2 }), tools.get({ key: "sum" }), tools.get({ key: "one" }),
    ];
    return { ends: await Promise.all(calls.map(caught)) };`,
    { set: ["kv/set", inNotes], get: ["kv/get", inNotes], delete: ["kv/delete", inNotes], step: "jobs/step" },
  ),
  ...step,
};

it("reads and writes made side by side, in tasks too, are made in the order in which they were issued", async () => {
  // As many calls as the tasks make, so that one that was charged twice would leave too few.
  const { database, id, output } = await started(racing, { limits: { maxToolCalls: 16 } });
  const nothing = { found: false };
  await expect(output()).resolves.toEqual({
    ends: [
      ...[{}, { found: true, value: 1 }, {}, nothing],
      ...[{ saw: 0 }, { saw: 1 }, { saw: 12 }],
      ...[{}, { found: true, value: 123 }, { found: true, value: 2 }],
    ],
  });
  const sums = ["notes sum 1", "notes sum 12", "notes sum 123"];
  expect(await written(database)).toEqual(["notes one 1", "without one", ...sums, "notes one 2"]);
  // Each call has its result right after its open.
  const calls = (await outline(database, id)).filter(line => /:(call|result)$/.test(line));
  const parts = calls.map(line => line.split(":").slice(-2));
  expect(parts).toHaveLength(26);
  const opens = parts.filter((_, index) => index % 2 === 0);
  expect(parts).toEqual(
    opens.flatMap(([path]) => [
      [path, "call"],
      [path, "result"],
    ]),
  );
});

it("a write over the limit is not made, and every call before it was charged once", async () => {
  const { database, output } = await started(racing, { limits: { maxToolCalls: 15 } });
  const { ends } = (await output()) as { ends: Json[] };
  // The last that was issued is the write of the last task, since the root issued all of its own at once.
  expect(ends.map(end => end === "limit")).toEqual(ends.map((_, index) => index === 6));
  expect(await written(database)).not.toContain("notes sum 123");
  expect((await written(database)).at(-1)).toBe("notes one 2");
});

const claiming = {
  ...scriptOf(
    "jobs/root",
    `const won = await tools.step({});
    await tools.set({ key: "one", value: 1 });
    return won;`,
    { step: "jobs/step", set: ["kv/set", inNotes] },
  ),
  ...scriptOf("jobs/step", `return tools.claim({ entries: [{ key: "work" }], ttlSeconds: 2 });`, {
    claim: "lease/claim",
  }),
};

it("a lease that a child task won and lost fails the caller's write, also when the run is taken up", async () => {
  const { database, keyValues, id, host } = await started(claiming, {}, { held: { at: "after", step: 10 } });
  const unlock = await holdLock(database, "BEGIN; INSERT INTO quasit_kv VALUES ('notes', 'one', '0', NULL)");
  await expect.poll(() => waitingWith(database, "INSERT INTO quasit_kv"), patience).toBe(1);
  const expired = `SELECT FROM quasit_lease_acquisitions
    WHERE expires_at <= extract(epoch FROM clock_timestamp()) * 1000`;
  await expect.poll(async () => (await asAdmin(expired, database)).rowCount, patience).toBe(1);
  await unlock();
  await expect.poll(() => outline(database, id), patience).toHaveLength(11);
  const steps = await outline(database, id);
  expect(steps.slice(-3)).toEqual(["8 5:5:0/1:call", "9 5:5:0/1:result", "10 5:5:0:close"]);
  const result = await recordedStep(database, id, 9, { kind: "result", path: "0/1" });
  expect(result).toMatchObject({ status: "failed", error: "lease_lost", message: "Lease lost: set" });
  await host.kill();
  const next = await localWritesProcess(database);
  await expect(next.result(id)).rejects.toThrow("SafeFailure: lease_lost");
  expect(await written(database)).toEqual(["lease work"]);
  await expect(keyValues.get("notes", "one")).resolves.toBeUndefined();
  expect(host.output() + next.output()).not.toContain("work");
});

it("a run that fails keeps the leases that it won, and shows their IDs nowhere", async () => {
  const files = scriptOf(
    "jobs/root",
    `await tools.claim({ entries: [{ key: "work" }], ttlSeconds: 600 }); throw new Error("failed");`,
    { claim: "lease/claim" },
  );
  const { database, id, host } = await started(files);
  await expect(host.result(id)).rejects.toThrow("SafeFailure: internal");
  await host.close();
  const { rows } = await asAdmin("SELECT key, id FROM quasit_lease_acquisitions", database);
  expect(rows).toEqual([{ key: "work", id: expect.any(String) as string }]);
  const result = await recordedStep(database, id, 4, { kind: "result", path: "0/0" });
  expect(result).toMatchObject({ status: "succeeded", output: { claimed: ["work"] } });
  const [{ id: leaseId }] = rows as [{ id: string }];
  expect(JSON.stringify(result) + host.output()).not.toContain(leaseId);
});

const refusing = scriptOf(
  "jobs/root",
  `${caught}
  const set = (key: string, value: unknown) => caught(tools.set({ key, value }));
  return { ends: [await set("a\\0b", 1), await set("", 1), await set("large", "x".repeat(262_144)), await set("one", 1),
    await caught(tools.beside({ key: "one" })), await caught(tools.revoked({ key: "one", value: 2 })) ] };`,
  { set: ["kv/set", inNotes], beside: ["kv/get", "with: { namespace: others }"], revoked: ["kv/set", inNotes] },
);

it("a write is bounded, stays in its namespace and is refused once its binding is revoked", async () => {
  const { database, revisions } = await hostedDatabase();
  await createWriteTables(database);
  await revoke(database, "revoked");
  const run = await admitted({ revisions }, await repository(refusing));
  const host = await localWritesProcess(database);
  await host.start(run);
  const ends = ["tool", "invalid", "tool", {}, { found: false }, "tool"];
  await expect(hostedOutput({ ask: () => host.result(run.id) } as never, run.id)).resolves.toEqual({ ends });
  expect(await written(database)).toEqual(["notes one 1"]);
});

const nested = {
  ...scriptOf("jobs/root", "return tools.step({});", { step: "jobs/step" }),
  ...scriptOf("jobs/step", `return tools.set({ key: "one", value: 1 });`, { set: ["kv/set", inNotes] }),
};

const own = scriptOf("jobs/root", "return tools.made({});", { made: "own/made" });

/** As if the server had admitted a tool that it never registered. */
function asOwn(body: EnvelopeBody): EnvelopeBody {
  const [root] = body.snapshot.tasks;
  const grant = { callerRevision: root?.revision ?? "", alias: "made", target: "own/made", allowed: true };
  return { ...body, terms: { state: "server", hosts: [storedTool(toolOf("own/made"))], grants: [grant], sources: [] } };
}

const inTest = (body: EnvelopeBody): EnvelopeBody => ({
  ...body,
  test: { live: ["kv/set"], answers: {}, modelGrants: [] },
});
const forPrivate = (body: EnvelopeBody): EnvelopeBody => ({ ...body, terms: { ...body.terms, state: "private" } });
const answering = (body: EnvelopeBody): EnvelopeBody => ({
  ...body,
  test: { live: [], answers: { "kv/set": [{ output: {} }] }, modelGrants: [] },
});
const twofold = { ...nested, ...scriptOf("kv/set", "return {};") };
const misspelt = scriptOf("jobs/root", "return tools.gett({});", { gett: "kv/gett" });

it.each<[string, Record<string, string>, (body: EnvelopeBody) => EnvelopeBody, string]>([
  ["is a test with the server's own state", nested, inTest, "record_invalid"],
  ["is a test with the server's own state that answers the write", nested, answering, "record_invalid"],
  ["is no test and has a private state", nested, forPrivate, "record_invalid"],
  ["is a test of a tool that a task is named like", twofold, body => forPrivate(inTest(body)), "invalid"],
  ["is a test of a tool that nobody has", misspelt, body => forPrivate(inTest(body)), "invalid"],
  ["binds a tool that is not registered", own, asOwn, "invalid"],
])("a run that %s ends before it begins, though it was admitted", async (_, files, change, code) => {
  const { database, id, host } = await started(files, { change, limits: limitsFor() });
  await expect(host.result(id)).rejects.toThrow(new RegExp(`SafeFailure: ${code}$`));
  expect(await outline(database, id)).toEqual([]);
  expect(await dispatched(database)).toBe(0);
  expect(await written(database)).toEqual([]);
});
