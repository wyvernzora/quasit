import { expect, it, onTestFinished, vi } from "vitest";

import { parseOverlay } from "@quasit/catalog";
import { inMemoryKeyValueStore, type JsonObject, type KeyValueStore, type ToolPolicy } from "@quasit/core";

import { taskFormats } from "../../../src/server/drivers.js";
import { toolPolicy } from "../../../dist/engine/tools/policy.js";
import { runsTime } from "../../support/durable/clock.ts";
import { outputOfRun } from "../../support/durable/sourced.ts";
import { admitted, hostedDatabase, hostedOutput, recordedStep, scriptOf } from "../../support/durable/hosted.ts";
import { createWriteTables, dispatched, written } from "../../support/durable/local-writes.ts";
import { localWritesProcess } from "../../support/durable/local-writes-process.ts";
import { startHere } from "../../support/durable/started-here.ts";
import { durableTest } from "../../support/durable/test.ts";
import { columnsHolding } from "../../support/durable/traces.ts";
import { repository } from "../../support/ref-workspace.js";
import { asAdmin } from "../../support/store/admin.ts";

const inNotes = "with: { namespace: notes }";
const caught = `const end = (call: Promise<unknown>) => call.catch(({ message }: any) => message);`;

/** What a server stores, all of whose readers and writers tell when they are asked. */
async function trapped() {
  const asked: string[] = [];
  const store = inMemoryKeyValueStore();
  await store.set("notes", "one", "production");
  const telling = (name: keyof KeyValueStore) =>
    vi.fn((...given: unknown[]) => {
      asked.push(name);
      return (store[name] as (...all: unknown[]) => unknown)(...given);
    });
  const keyValues = {
    get: telling("get"),
    set: telling("set"),
    delete: telling("delete"),
    list: telling("list"),
  } as unknown as KeyValueStore;
  const tell = (what: string) => () => {
    asked.push(what);
    return Promise.reject(new Error(what));
  };
  const changes = { sessions: { connect: tell("session") as never }, holdPermission: tell("permission") };
  const acquire = () => {
    asked.push("connection");
    throw new Error("connection");
  };
  return { asked, own: { keyValues, changes, connections: { acquire } } };
}

const writing = `${caught}
  const set = await end(tools.set({ key: "one", value: "private" }));
  return { set, get: await end(tools.get({ key: "one" })) };`;
const nested = {
  ...scriptOf("jobs/root", "return tools.step({});", { step: "jobs/step" }),
  ...scriptOf("jobs/step", writing, { set: ["kv/set", inNotes], get: ["kv/get", inNotes] }),
};
const live = ["kv/set", "kv/get"];

durableTest("a test run that sets a value gets that, and reaches none that the server stores", async ({ durable }) => {
  const stored = await hostedDatabase();
  const { asked, own } = await trapped();
  const run = await admitted(stored, await repository(nested), { test: { live } });
  expect(run.body.terms.state).toBe("private");
  onTestFinished(runsTime.reset);
  // It is asked between the issue of a call and its turn.
  const slowPolicy: ToolPolicy = (...given) => {
    runsTime.block(1_000);
    return toolPolicy(...given);
  };
  await startHere(durable, run, { revisions: stored.revisions, policy: slowPolicy, ...own });
  expect(await outputOfRun(durable, run.id)).toEqual({ set: {}, get: { found: true, value: "private" } });
  expect(asked).toEqual([]);
  // The root and the task have two steps each before it, after the listing.
  const open = await recordedStep(durable.database, run.id, 5, { kind: "open", path: "0/0/0" });
  expect(open).toMatchObject({ name: "kv/set", mode: "live", input: { namespace: "notes", value: "private" } });
  const result = await recordedStep(durable.database, run.id, 6, { kind: "result", path: "0/0/0" });
  expect(result).toMatchObject({ status: "succeeded", operation: { order: 0 } });
  expect(result.operation?.at).toBeGreaterThanOrEqual(open.at + 1_000);
});

const mocking = scriptOf(
  "jobs/root",
  `${caught}
  const set = (key: string) => end(tools.set({ key, value: key }));
  const get = (key: string) => end(tools.get({ key }));
  const claim = (ttlSeconds: number) => end(tools.claim({ entries: [{ key: "work" }], ttlSeconds }));
  return {
    pinned: [await set("pinned"), await get("pinned")], fixed: [await set("kept"), await end(tools.drop({ key: "kept" })), await get("kept")],
    claims: [await claim(1), await claim(60), await end(tools.back({ keys: ["work"] })), await claim(61)] };`,
  {
    set: ["kv/set", inNotes],
    get: ["kv/get", inNotes],
    drop: ["kv/delete", inNotes],
    claim: "lease/claim",
    back: "lease/release",
  },
);

durableTest("what the plan answers or refuses changes no private state", async ({ durable }) => {
  const stored = await hostedDatabase();
  const { asked, own } = await trapped();
  const answers = {
    "kv/set": [{ input: { key: "pinned", value: "pinned", namespace: "notes" }, output: {} }],
    "kv/delete": [{ output: {} }],
    "lease/claim": [{ input: { entries: [{ key: "work" }], ttlSeconds: 1 }, output: { claimed: ["work"] } }],
  };
  const test = { live: ["kv/set", "kv/get", "kv/delete", "lease/claim"], answers };
  const run = await admitted(stored, await repository(mocking), { test });
  await startHere(durable, run, { revisions: stored.revisions, ...own });
  expect(await outputOfRun(durable, run.id)).toEqual({
    pinned: [{}, { found: false }],
    fixed: [{}, {}, { found: true, value: "kept" }],
    claims: [{ claimed: ["work"] }, { claimed: ["work"] }, "Tool failed", { claimed: [] }],
  });
  expect(asked).toEqual([]);
  // The eighth call, after the listing and two steps of the root.
  const back = await recordedStep(durable.database, run.id, 17, { kind: "open", path: "0/7" });
  expect(back).toMatchObject({ name: "lease/release", mode: "refused" });
});

const everyWriter = {
  ...scriptOf("jobs/root", "return tools.step(input);", { step: "jobs/step" }),
  ...scriptOf("jobs/step", "return {};"),
};
const overlay = parseOverlay(
  scriptOf(
    "jobs/step",
    `${caught}
    const entries = [{ key: "work", value: input }, { key: "more" }];
    return { ends: [
      await end(tools.put({ key: "one", value: input })), await end(tools.look({ key: "one" })), await end(tools.all({})),
      await end(tools.take({ entries, ttlSeconds: 60 })), await end(tools.take({ entries, ttlSeconds: 60 })),
      await end(tools.back({ keys: ["more"] })), await end(tools.take({ entries, ttlSeconds: 60 })),
      await end(tools.drop({ key: "one" })), await end(tools.look({ key: "one" })) ] };`,
    {
      put: ["kv/set", inNotes],
      drop: ["kv/delete", inNotes],
      take: "lease/claim",
      back: "lease/release",
      look: ["kv/get", inNotes],
      all: ["kv/list", inNotes],
    },
  ),
  taskFormats,
);

it("two test runs at once change no table of the server by any alias, though an overlay makes them write", async () => {
  const { database, revisions, keyValues } = await hostedDatabase();
  await keyValues.set("notes", "one", "production");
  await createWriteTables(database);
  const workspace = await repository(everyWriter);
  const test = { live: ["kv/set", "kv/delete", "lease/claim", "lease/release", "kv/get", "kv/list"] };
  const inputs = [{ of: "first" }, { of: "second" }];
  const admit = (input: JsonObject) => admitted({ revisions }, workspace, { test, overlay, input });
  const runs = await Promise.all(inputs.map(admit));
  const host = await localWritesProcess(database);
  await Promise.all(runs.map(host.start));
  for (const [index, { id }] of runs.entries()) {
    const input = inputs[index];
    const output = await hostedOutput({ ask: () => host.result(id) } as never, id);
    // Every lease is still held as a run ends, and no other run has met one.
    expect(output).toEqual({
      ends: [
        ...[{}, { found: true, value: input }, { entries: [{ key: "one", value: input }] }],
        ...[{ claimed: [input, "more"] }, { claimed: [] }, {}, { claimed: ["more"] }],
        ...[{}, { found: false }],
      ],
    });
    // The fourth call of the task.
    const claim = await recordedStep(database, id, 12, { kind: "result", path: "0/0/3" });
    const [win] = claim.operation?.acquired ?? [];
    expect(win).toMatchObject({ key: "work", position: 0 });
    expect(await columnsHolding(win?.id ?? "", database)).toEqual([]);
  }
  expect(host.output()).toBe("");
  expect([await dispatched(database), await written(database)]).toEqual([0, []]);
  await expect(keyValues.get("notes", "one")).resolves.toMatchObject({ value: "production" });
  const { rowCount } = await asAdmin("SELECT FROM quasit_lease_acquisitions", database);
  expect(rowCount).toBe(0);
});
