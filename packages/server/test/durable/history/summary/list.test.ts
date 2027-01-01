import type { GetWorkflowsInput } from "@dbos-inc/dbos-sdk";
import { expect, it, onTestFinished, vi } from "vitest";

import type { ReadBounds } from "../../../../dist/durable/history/summary/bounds.js";
import type { RunSources } from "../../../../dist/durable/history/summary/facts.js";
import { type ClassifiedListQuery, listClassifiedRuns } from "../../../../dist/durable/history/summary/list.js";
import { keptMs } from "../../../../dist/store/saved/admitted/expired.js";
import { classifiedWorld, recordedSources, withoutPayloads } from "../../../support/durable/classified.ts";

/** Epoch milliseconds. */
const at = 1_700_000_000_000;

const failed = "ERROR";

async function list(sources: RunSources, query: ClassifiedListQuery, bounds?: ReadBounds) {
  const { runs, ...rest } = await listClassifiedRuns(sources, query, bounds);
  return { ids: runs.map(({ id }) => id), ...rest };
}

/** The IDs of each answer until nothing follows, or until there are more than any test here expects. */
async function listAll(sources: RunSources, query: ClassifiedListQuery, bounds?: ReadBounds) {
  const answers: string[][] = [];
  let after: ClassifiedListQuery["after"];
  do {
    const { ids, next } = await list(sources, { ...query, ...(after && { after }) }, bounds);
    answers.push(ids);
    after = next;
  } while (after && answers.length < 30);
  return answers;
}

it("answers the runs of every queue and epoch once in one order, and nothing foreign", async () => {
  const world = await classifiedWorld();
  await world.storeAll({
    b: { at, queue: "runs", epoch: "past" },
    oldest: { at: at - 1, queue: "other", status: "ENQUEUED" },
    c: { at, queue: "other" },
    a: { at, queue: "other", epoch: "past", status: "PENDING" },
    d: { at, queue: "runs", status: failed },
    newest: { at: at + 1 },
    "bb workflow": { at, workflowName: "other" },
    "bb application": { at, application: "other" },
    "bb nobody": { at, application: null },
    "nobody first": { at: at + 2, application: null },
    "nobody last": { at: at - 2, application: null },
  });
  await withoutPayloads(world);
  const { sources, listings, statements, skipsAsked } = recordedSources(world);
  const all = ["newest", "d", "c", "b", "a", "oldest"];
  for (const limit of [1, 2, 3, 6, 7]) {
    for (const pageSize of [1, 2, 3, 100]) {
      const answers = await listAll(sources, { limit }, { pageSize, maxPages: 20 });
      expect(answers.flat(), `${String(limit)} of pages of ${String(pageSize)}`).toEqual(all);
    }
  }
  expect(listings.every(({ loadInput, loadOutput }) => loadInput === false && loadOutput === false)).toBe(true);
  expect(new Set(skipsAsked.flat())).toEqual(new Set(all));
  expect(statements.filter(text => !/FROM quasit_run_(interruption|cancellation) /.test(text))).toEqual([]);
});

it("leaves out an old run that is deleted before what is recorded of it is read, and none that is there", async () => {
  const world = await classifiedWorld();
  const old = { status: "CANCELLED", completedAt: at + 1 };
  const agesMeanwhile = { at: at - 1, completedAt: Date.now() - keptMs + 86_460_000 };
  await world.storeAll({ gone: { at, ...old }, kept: { at, ...old }, agesMeanwhile });
  const { sources } = recordedSources(world);
  onTestFinished(() => void vi.useRealTimers());
  const listWorkflows = async (options: GetWorkflowsInput) => {
    const found = await sources.library.listWorkflows(options);
    await world.client.deleteWorkflow("gone");
    vi.useFakeTimers({ toFake: ["Date"], now: options.workflowIDs ? Date.now() + 120_000 : Date.now() });
    return found;
  };
  expect(await list({ ...sources, library: { listWorkflows } }, { limit: 3 })).toEqual({
    ...{ ids: ["kept", "agesMeanwhile"], missing: 0 },
  });
});

it("ends at its last match when a page holds more than it may answer", async () => {
  const world = await classifiedWorld();
  await world.storeAll({ e: { at }, d: { at, status: failed }, c: { at }, b: { at }, a: { at, status: failed } });
  const { sources, listings } = recordedSources(world, { c: "still running" });
  const query = { limit: 1, status: "succeeded" } as const;
  expect(await list(sources, query)).toEqual({ ids: ["e"], next: { createdAt: at, id: "e" }, missing: 0 });
  expect(listings).toHaveLength(1);
  expect(await listAll(sources, query)).toEqual([["e"], ["b"]]);
});

it("stops at its bound with what it has and the place to go on from, also when it has nothing", async () => {
  const world = await classifiedWorld();
  const names = Array.from({ length: 7 }, (_, index) => `run ${String(index)}`);
  await world.storeAll(Object.fromEntries(names.map((name, index) => [name, { at: at - index }])));
  // The first and the last are real.
  const skips = Object.fromEntries(names.slice(1, 6).map(name => [name, "still running"]));
  const { sources, listings, statements, skipsAsked } = recordedSources(world, skips);
  const query = { limit: 2, status: "succeeded" } as const;
  const bounds = { pageSize: 1, maxPages: 3 };
  const placeOf = (index: number) => ({ createdAt: at - index, id: `run ${String(index)}` });
  const first = await list(sources, query, bounds);
  expect(first).toEqual({ ids: ["run 0"], next: placeOf(2), missing: 1 });
  // Each page reads one listing, or two after a place, and the marks, the requests and the skips once.
  expect({ listings: listings.length, statements: statements.length, skips: skipsAsked.length }).toEqual({
    listings: 1 + 2 + 2,
    statements: 3 * 2,
    skips: 3,
  });
  const second = await list(sources, { ...query, after: placeOf(2) }, bounds);
  expect(second).toEqual({ ids: [], next: placeOf(5), missing: 2 });
  const last = await list(sources, { ...query, after: placeOf(5) }, bounds);
  expect(last).toEqual({ ids: ["run 6"], missing: 0 });
});
