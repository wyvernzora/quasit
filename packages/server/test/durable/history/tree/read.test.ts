import type { GetWorkflowsInput } from "@dbos-inc/dbos-sdk";
import { expect, it } from "vitest";

import { classifiedWorld } from "../../../support/durable/classified.ts";
import { type CraftedStep, saveSteps } from "../../../support/durable/crafted.ts";
import {
  at,
  conversation,
  entered,
  operation,
  payload,
  steps,
  telling,
  unanswered,
  used,
} from "../../../support/durable/telling.ts";
import { everything, treesOf } from "../../../support/durable/tree-reading.ts";

const whole = { ...unanswered, 4: steps.result("0/0", {}), 5: steps.close("0", {}) };

const epoch = "present";
const run = { id: "one", epoch };

/** A run that has this status and these steps, with what reads its tree. */
async function saved(status: string, saved: Readonly<Record<number, CraftedStep>>, attributes = {}) {
  const world = await classifiedWorld();
  await world.storeAll({ one: { at, status, epoch, attributes, completedAt: at + 1 } });
  await saveSteps(world.database, "one", saved);
  return world;
}

const { disclosure } = everything;

it("the tree of a run holds only what may be shown of it", async () => {
  const world = await saved("SUCCESS", telling);
  const found = async (atAdmission: boolean, now: boolean, shown = disclosure) => {
    const read = await treesOf(world.database, { atAdmission: () => Promise.resolve(atAdmission), now: () => now });
    const answer = await read(run, { ...everything, disclosure: shown });
    expect(answer).toMatchObject({ incomplete: [], tree: { usage: used, calls: [{ name: "root" }] } });
    const text = JSON.stringify(answer);
    for (const kept of [operation.input, operation.outcome.digest, "fake", "5:5:0"]) {
      expect(text).not.toContain(kept);
    }
    return [...new Set(text.match(/sentinel-\w+/g))].sort();
  };
  expect(await found(true, true), "allowed then and now").toEqual([conversation, payload]);
  expect(await found(true, false), "allowed then").toEqual([payload]);
  expect(await found(false, true), "allowed now").toEqual([payload]);
  expect(await found(false, false), "never allowed").toEqual([payload]);
  expect(await found(true, true, { ...disclosure, payloads: false }), "no payloads").toEqual([conversation]);
  await world.change("one", `attributes = '{"test":true}'`);
  expect(await found(false, false), "a test run").toEqual([conversation, payload]);
  expect(await found(true, true, { conversation: false, payloads: false }), "nothing disclosed").toEqual([]);
});

it("no tree is told if nobody can say whether the run may show its conversation", async () => {
  const { database } = await saved("SUCCESS", whole);
  const atAdmission = () => Promise.reject(new Error("sentinel-private"));
  const read = await treesOf(database, { atAdmission, now: () => true });
  expect(await read(run, everything)).toEqual({ failure: "unavailable" });
});

it("a conversation is not shown once the server forbids it, also while the admission is asked", async () => {
  const { database } = await saved("SUCCESS", telling);
  let isOn = true;
  const atAdmission = () => Promise.resolve((isOn = false)).then(() => true);
  const read = await treesOf(database, { atAdmission, now: () => isOn });
  const answer = await read(run, everything);
  expect(answer).toHaveProperty("tree");
  expect(JSON.stringify(answer)).not.toContain(conversation);
});

it("a run without a root is complete only if it was skipped", async () => {
  const world = await saved("SUCCESS", {});
  const read = await treesOf(world.database, undefined, {
    skips: { readMany: () => Promise.resolve(new Map([["skipped", "too late"]])) },
  });
  await world.storeAll({
    skipped: { at, epoch },
    interrupted: { at, epoch, status: "ERROR" },
  });
  await world.mark("interrupted");
  const answerOf = async (id: string) => read({ id, epoch }, everything);
  const skipped = await answerOf("skipped");
  expect(skipped).toMatchObject({
    run: { status: "skipped" },
    incomplete: [],
    tree: { status: "succeeded", calls: [] },
  });
  expect("tree" in skipped && Object.keys(skipped.tree).sort()).toEqual([
    "calls",
    "runId",
    "startedAt",
    "status",
    "task",
  ]);
  for (const [id, status] of [
    ["one", "succeeded"],
    ["interrupted", "interrupted"],
  ] as const) {
    const unknown = { status, incomplete: true, usage: { complete: false }, calls: [] };
    expect(await answerOf(id)).toMatchObject({ incomplete: ["missing_end"], tree: unknown });
  }
});

it("nothing is read of a run that the caller may not see", async () => {
  const { database, client } = await saved("SUCCESS", whole);
  const asked: GetWorkflowsInput[] = [];
  const listWorkflows = (options: GetWorkflowsInput) => client.listWorkflows((asked.push(options), options));
  const read = await treesOf(database, undefined, { library: { listWorkflows } });
  expect(await read(run, { ...everything, mayRead: () => Promise.resolve(false) })).toEqual({ failure: "denied" });
  expect(asked).toEqual([]);
});

it("a run that ends while it is read is shown as it ended", async () => {
  const world = await saved("PENDING", unanswered);
  const listWorkflows = async (options: GetWorkflowsInput) => {
    await saveSteps(world.database, "one", whole);
    await world.change("one", "status = 'SUCCESS'");
    return world.client.listWorkflows(options);
  };
  const read = await treesOf(world.database, undefined, { library: { listWorkflows } });
  const ended = { status: "succeeded", calls: [{ status: "succeeded", children: [{ status: "succeeded" }] }] };
  expect(await read(run, everything)).toMatchObject({ run: { status: "succeeded" }, incomplete: [], tree: ended });
});

it("an old run that is deleted before what is recorded of it is read has no tree", async () => {
  const { change, client, database } = await saved("SUCCESS", whole);
  await change("one", "completed_at = 1");
  const listWorkflows = async (options: GetWorkflowsInput) => {
    const found = await client.listWorkflows(options);
    await client.deleteWorkflow("one");
    return found;
  };
  const read = await treesOf(database, undefined, { library: { listWorkflows } });
  expect(await read(run, everything)).toEqual({ failure: "missing_status" });
});

it("a run whose status is never that of its steps is shown as it was when they were read", async () => {
  const { database, client } = await saved("PENDING", unanswered);
  const listWorkflows = async (options: GetWorkflowsInput) =>
    (await client.listWorkflows(options)).map(each => ({ ...each, status: "SUCCESS" }));
  const read = await treesOf(database, undefined, { library: { listWorkflows } });
  const answer = await read(run, everything);
  expect(answer).toMatchObject({ run: { status: "running" }, incomplete: ["active"], tree: { status: "running" } });
  expect(JSON.stringify(answer)).not.toMatch(/completedAt|endedAt|uncertainEffect/);
});

it("a run is not said to have succeeded over a root that failed", async () => {
  const { database } = await saved("SUCCESS", { ...entered, 3: steps.close("0", "provider") });
  const failed = { status: "failed", error: "provider" };
  expect(await (await treesOf(database))(run, everything)).toMatchObject({
    run: { rawStatus: "SUCCESS", status: "failed" },
    incomplete: ["contradiction"],
    tree: { ...failed, incomplete: true, calls: [failed] },
  });
});

it("a call that was never answered may have had an effect", async () => {
  const { database } = await saved("ERROR", unanswered);
  const lost = { path: "0/0", status: "unfinished", incomplete: true, uncertainEffect: true };
  expect(await (await treesOf(database))(run, everything)).toMatchObject({
    run: { status: "failed" },
    incomplete: ["missing_end"],
    tree: { status: "failed", calls: [{ path: "0", children: [lost] }] },
  });
});
