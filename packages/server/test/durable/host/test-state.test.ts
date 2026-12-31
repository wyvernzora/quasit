import { expect, it, vi } from "vitest";

import { parseOverlay } from "@quasit/catalog";
import { inMemoryKeyValueStore, type KeyValueStore } from "@quasit/core";
import { taskFormats } from "@quasit/server";

import { outputOfRun } from "../../support/durable/sourced.ts";
import { admitted, hostedDatabase, hostedOutput, recordedStep, scriptOf } from "../../support/durable/hosted.ts";
import { createWriteTables, dispatched, written } from "../../support/durable/local-writes.ts";
import { localWritesProcess } from "../../support/durable/local-writes-process.ts";
import { startHere } from "../../support/durable/started-here.ts";
import { durableTest } from "../../support/durable/test.ts";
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

durableTest("a test run that sets and gets a value reaches none that the server stores", async ({ durable }) => {
  const stored = await hostedDatabase();
  const { asked, own } = await trapped();
  const run = await admitted(stored, await repository(nested), { test: { live } });
  expect(run.body.terms.state).toBe("private");
  await startHere(durable, run, { revisions: stored.revisions, ...own });
  expect(await outputOfRun(durable, run.id)).toEqual({ set: "Tool failed", get: "Tool failed" });
  expect(asked).toEqual([]);
  // Refused at the call, and not by the plan. The root and the task have two steps each before it, after the listing.
  const open = await recordedStep(durable.database, run.id, 5, { kind: "open", path: "0/0/0" });
  expect(open).toMatchObject({ name: "kv/set", mode: "live", input: { namespace: "notes", value: "private" } });
  const result = await recordedStep(durable.database, run.id, 6, { kind: "result", path: "0/0/0" });
  expect(result).toMatchObject({ status: "failed", errorText: "Tool unavailable or no longer permitted" });
});

const everyWriter = {
  ...scriptOf("jobs/root", "return tools.step({});", { step: "jobs/step" }),
  ...scriptOf("jobs/step", "return {};"),
};
const overlay = parseOverlay(
  scriptOf(
    "jobs/step",
    `${caught}
    return { ends: [
      await end(tools.put({ key: "one", value: "private" })), await end(tools.drop({ key: "one" })),
      await end(tools.take({ entries: [{ key: "work" }], ttlSeconds: 60 })), await end(tools.back({ keys: ["work"] })),
      await end(tools.look({ key: "one" })), await end(tools.all({})) ] };`,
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
  const runs = [
    await admitted({ revisions }, workspace, { test, overlay }),
    await admitted({ revisions }, workspace, { test, overlay }),
  ];
  const host = await localWritesProcess(database);
  await Promise.all(runs.map(host.start));
  const ends = Array.from({ length: 6 }, () => "Tool failed");
  for (const { id } of runs) {
    await expect(hostedOutput({ ask: () => host.result(id) } as never, id)).resolves.toEqual({ ends });
  }
  expect([await dispatched(database), await written(database)]).toEqual([0, []]);
  await expect(keyValues.get("notes", "one")).resolves.toMatchObject({ value: "production" });
  const { rowCount } = await asAdmin("SELECT FROM quasit_lease_acquisitions", database);
  expect(rowCount).toBe(0);
});
