import type { GetWorkflowsInput } from "@dbos-inc/dbos-sdk";
import type { Pool } from "pg";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";

import {
  mostRunsInMillisecond,
  readRunPage,
  type RunMetadataSources,
  type RunPageQuery,
  type RunPosition,
} from "../../../dist/durable/history/metadata.js";
import { listClassifiedRuns } from "../../../dist/durable/history/summary/list.js";
import type { RunAttributes } from "../../../dist/durable/records.js";
import { openDatabase, type RunsDatabase } from "../../../dist/durable/start-up/database.js";
import { postgresInterruptionStore } from "../../../dist/store/interruptions/store.js";
import { applySchema } from "../../../dist/store/schema.js";
import { openPool, withPostgres } from "../../support/store/database.js";

interface Queued {
  readonly at: number;
  readonly status?: string;
  readonly attributes?: RunAttributes;
  readonly workflowName?: string;
  readonly applicationName?: string;
}

/** Epoch milliseconds, each later than the one before. */
const early = 1_700_000_000_000;
const middle = early + 1;
const late = early + 2;

const refusal = new Error("connect 10.0.0.1 as admin");

const tooMany = `More than ${String(mostRunsInMillisecond)} runs were created in one millisecond`;

withPostgres("a page of durable runs without their content", url => {
  let library: RunsDatabase;
  let pool: Pool;

  beforeAll(async () => {
    library = await openDatabase({ url: url(), sessions: 2 });
    await library.createTables();
    pool = openPool(url());
    await applySchema(pool);
    return async () => {
      await pool.end();
      await library.close();
    };
  });

  beforeEach(async () => {
    await pool.query("DELETE FROM dbos.workflow_status");
    await pool.query("DELETE FROM quasit_run_interruption");
  });

  /** Put a run on a queue that nothing receives, then give it the time and what else it is to have. */
  async function queue(id: string, { at, status = "ENQUEUED", attributes, ...names }: Queued) {
    const options = { workflowName: names.workflowName ?? "run", workflowID: id, queueName: "never-received" };
    await library.client.enqueue({ ...options, ...(attributes && { attributes }) }, "input");
    const change = `UPDATE dbos.workflow_status
      SET created_at = $2, status = $3, application_name = coalesce($4, application_name) WHERE workflow_uuid = $1`;
    await pool.query(change, [id, at, status, names.applicationName]);
  }

  /** In the order given, which is not that of a page. */
  async function queueAll(runs: Record<string, Queued>) {
    for (const [id, run] of Object.entries(runs)) {
      await queue(id, run);
    }
  }

  const mark = (id: string, position: number) =>
    pool.query("INSERT INTO quasit_run_interruption VALUES ($1, 5, 'timeout', $2, '0', 1)", [id, position]);

  /** What a page is read from, with the options of each listing and the values of each statement for marks. */
  function recorded(beforeListing: (index: number) => Promise<unknown> = () => Promise.resolve()) {
    const listings: GetWorkflowsInput[] = [];
    const statements: unknown[][] = [];
    const query = (text: string, values: unknown[] = []) => {
      statements.push(values);
      return pool.query(text, values);
    };
    const listWorkflows = async (options: GetWorkflowsInput = {}) => {
      // Copied, since the library writes its defaults into them.
      listings.push({ ...options });
      await beforeListing(listings.length);
      return library.client.listWorkflows(options);
    };
    const sources: RunMetadataSources = {
      library: { listWorkflows },
      interruptions: postgresInterruptionStore({ query }),
    };
    return { sources, listings, statements };
  }

  const read = (query: RunPageQuery) => readRunPage(recorded().sources, query);

  async function idsOf(query: RunPageQuery) {
    const { runs, next } = await read(query);
    return { ids: runs.map(({ id }) => id), next };
  }

  /** The IDs of each page until none follows, or until there are more pages than runs. */
  async function pagesOf(query: RunPageQuery) {
    const pages: string[][] = [];
    let after: RunPosition | undefined;
    do {
      const { ids, next } = await idsOf({ ...query, ...(after && { after }) });
      pages.push(ids);
      after = next;
    } while (after && pages.length < 20);
    return pages;
  }

  it("answers every run once, newest first and then by ID, whatever the limit cuts", async () => {
    const at = (time: number) => ({ at: time });
    await queueAll({ d: at(middle), oldest: at(early - 1), B: at(middle), newest: at(late + 1), "a-1": at(middle) });
    await queueAll({ e: at(early), a: at(middle), g: at(early), c: at(middle), alone: at(late), f: at(early) });
    const all = ["newest", "alone", "d", "c", "a-1", "a", "B", "g", "f", "e", "oldest"];
    for (const limit of [1, 2, 3, 4, 5, 6, 7, 10, 11, 12]) {
      const pages = await pagesOf({ limit });
      expect(pages.flat(), `pages of ${String(limit)}`).toEqual(all);
      expect(pages.length, `pages of ${String(limit)}`).toBe(Math.ceil(all.length / limit));
    }
  });

  it("answers the same page after a position once the run there is deleted", async () => {
    await queueAll({ a: { at: early }, b: { at: middle }, c: { at: middle }, d: { at: middle } });
    const { next } = await idsOf({ limit: 2 });
    expect(next).toEqual({ createdAt: middle, id: "c" });
    const query = { limit: 5, ...(next && { after: next }) };
    expect(await idsOf(query)).toEqual({ ids: ["b", "a"], next: undefined });
    await library.client.deleteWorkflow("c");
    expect(await idsOf({ limit: 5 })).toEqual({ ids: ["d", "b", "a"], next: undefined });
    expect(await idsOf(query)).toEqual({ ids: ["b", "a"], next: undefined });
  });

  it("answers the same page after a position once newer runs were created", async () => {
    await queueAll({ a: { at: early }, b: { at: middle }, c: { at: middle }, d: { at: late } });
    const { ids, next } = await idsOf({ limit: 2 });
    expect(ids).toEqual(["d", "c"]);
    await queueAll({ e: { at: late }, f: { at: late + 1 }, g: { at: middle } });
    expect(await idsOf({ limit: 2, ...(next && { after: next }) })).toEqual({ ids: ["b", "a"], next: undefined });
  });

  it("answers an old unfinished run on the first page of those, behind newer finished ones", async () => {
    const finished = { at: late, status: "SUCCESS" };
    await queueAll({ old: { at: early }, a: finished, b: finished, c: finished, d: { at: middle, status: "ERROR" } });
    await queue("taken", { at: early, status: "PENDING" });
    const statuses = ["ENQUEUED", "PENDING"] as const;
    expect(await idsOf({ limit: 2, statuses })).toEqual({ ids: ["taken", "old"], next: undefined });
    expect(await idsOf({ limit: 1, statuses: ["ERROR"] })).toEqual({ ids: ["d"], next: undefined });
  });

  it("fills a page with runs that have the attributes asked for, past others between them", async () => {
    const test = (at: number, isTest: boolean) => ({ at, attributes: { test: isTest, task: "one" } });
    await queueAll({ a: test(early, false), b: test(early, true), c: test(middle, false), d: test(middle, true) });
    await queueAll({ e: test(middle, false), f: test(late, true), none: { at: late } });
    expect(await pagesOf({ limit: 2, attributes: { test: false } })).toEqual([["e", "c"], ["a"]]);
    expect(await pagesOf({ limit: 2, attributes: { test: false, task: "two" } })).toEqual([[]]);
  });

  it.each([
    { what: "another workflow", foreign: { workflowName: "other" } },
    { what: "another application", foreign: { applicationName: "other" } },
  ])("never answers a run of $what", async ({ foreign }) => {
    // One in the millisecond a page starts in, one between, and one in the millisecond a page ends in.
    await queueAll({ a: { at: early }, b: { at: early }, c: { at: early }, d: { at: late }, e: { at: late } });
    await queueAll({ aa: { at: early, ...foreign }, dd: { at: late, ...foreign }, m: { at: middle, ...foreign } });
    const stored = await pool.query("SELECT FROM dbos.workflow_status");
    expect(stored.rowCount).toBe(8);
    const after = { createdAt: late, id: "e" };
    expect(await idsOf({ limit: 2, after })).toEqual({ ids: ["d", "c"], next: { createdAt: early, id: "c" } });
    expect(await pagesOf({ limit: 1 })).toEqual([["e"], ["d"], ["c"], ["b"], ["a"]]);
  });

  it("leaves out a workflow that names no application and goes on after it", async () => {
    await queueAll({ a: { at: early }, b: { at: middle }, c: { at: late }, d: { at: late } });
    await pool.query("UPDATE dbos.workflow_status SET application_name = NULL WHERE workflow_uuid IN ('b', 'c')");
    const { sources, statements } = recorded();
    const { runs, next } = await readRunPage(sources, { limit: 2 });
    expect(runs.map(({ id }) => id)).toEqual(["d"]);
    expect(next).toEqual({ createdAt: late, id: "c" });
    expect(statements).toEqual([[["d"]]]);
    expect(await pagesOf({ limit: 1 })).toEqual([["d"], [], [], ["a"]]);
  });

  it("answers what the library has of a run but its input and its result, which it never asks for", async () => {
    await queueAll({ a: { at: early }, b: { at: early }, c: { at: early }, d: { at: late }, e: { at: late } });
    await pool.query("UPDATE dbos.workflow_status SET status = 'SUCCESS' WHERE workflow_uuid = 'd'");
    await pool.query("INSERT INTO dbos.workflow_output (workflow_uuid, output) VALUES ('d', 'result')");
    const [whole] = await library.client.listWorkflows({ workflowIDs: ["d"] });
    expect(whole).toMatchObject({ input: ["input"], output: "result" });
    const { sources, listings } = recorded();
    const { runs } = await readRunPage(sources, { limit: 2, after: { createdAt: late, id: "e" } });
    expect(runs.map(({ id }) => id)).toEqual(["d", "c"]);
    expect(JSON.stringify(runs)).not.toMatch(/input|result/);
    const contentAsked = listings.map(({ loadInput, loadOutput }) => ({ loadInput, loadOutput }));
    expect(contentAsked).toEqual(Array(3).fill({ loadInput: false, loadOutput: false }));
  });

  it("gives each time, the status and the attributes as the library has them", async () => {
    await queueAll({ bare: { at: early }, full: { at: late, attributes: { test: true, task: "one" } } });
    const times = `UPDATE dbos.workflow_status SET status = 'MAX_RECOVERY_ATTEMPTS_EXCEEDED', recovery_attempts = 3,
      application_version = 'epoch', updated_at = 11, started_at_epoch_ms = 12, completed_at = 13,
      workflow_timeout_ms = 14, workflow_deadline_epoch_ms = 15 WHERE workflow_uuid = 'full'`;
    await pool.query(times);
    await pool.query("UPDATE dbos.workflow_status SET updated_at = 16 WHERE workflow_uuid = 'bare'");
    const [full, bare] = (await read({ limit: 2 })).runs;
    expect(full).toEqual({
      id: "full",
      epoch: "epoch",
      status: "MAX_RECOVERY_ATTEMPTS_EXCEEDED",
      attempts: 3,
      attributes: { test: true, task: "one" },
      createdAt: late,
      updatedAt: 11,
      dequeuedAt: 12,
      completedAt: 13,
      timeoutMs: 14,
      deadline: 15,
      interruption: undefined,
    });
    expect(bare).toMatchObject({ id: "bare", status: "ENQUEUED", attributes: {}, createdAt: early, updatedAt: 16 });
    expect(bare).toMatchObject({ dequeuedAt: undefined, completedAt: undefined });
    expect(bare).toMatchObject({ timeoutMs: undefined, deadline: undefined });
  });

  it("joins the marks of exactly its runs in one statement, whatever their statuses", async () => {
    await queueAll({ f: { at: late, status: "ERROR" }, e: { at: late, status: "ERROR" }, d: { at: late } });
    await queueAll({ c: { at: late, status: "SUCCESS" }, b: { at: late }, a: { at: early } });
    await mark("f", 1);
    await mark("c", 2);
    await mark("b", 3);
    const { sources, statements } = recorded();
    const { runs } = await readRunPage(sources, { limit: 4 });
    const marked = (position: number) => ({ detectedAt: 5, reason: "timeout", position, path: "0", count: 1 });
    expect(runs.map(({ id, interruption }) => [id, interruption])).toEqual([
      ["f", marked(1)],
      ["e", undefined],
      ["d", undefined],
      ["c", marked(2)],
    ]);
    expect(statements).toEqual([[["f", "e", "d", "c"]]]);
  });

  it("refuses a page that ends or starts in a millisecond with more runs than it may hold", async () => {
    await queueAll({ after: { at: early }, x: { at: middle }, before: { at: late } });
    const ids = Array.from({ length: mostRunsInMillisecond - 1 }, (_, index) => `many ${String(index)}`);
    await Promise.all(ids.map(id => queue(id, { at: middle })));
    const inside = { limit: 1, after: { createdAt: middle, id: "x" } };
    expect((await idsOf({ limit: 2 })).ids).toEqual(["before", "x"]);
    expect((await idsOf(inside)).ids).toEqual(["many 998"]);
    await queue("one more", { at: middle });
    await expect(read({ limit: 2 })).rejects.toThrow(tooMany);
    await expect(read(inside)).rejects.toThrow(tooMany);
    const facts = { db: pool, skips: { readMany: () => Promise.resolve(new Map<string, string>()) } };
    await expect(listClassifiedRuns({ ...recorded().sources, ...facts }, { limit: 1 })).rejects.toThrow(tooMany);
    // Neither misses a run, whichever of the millisecond the library lists.
    expect((await idsOf({ limit: 1 })).ids).toEqual(["before"]);
    expect((await idsOf({ limit: 1, after: { createdAt: middle - 1, id: "z" } })).ids).toEqual(["after"]);
  });

  it.each<{ how: string; fail: () => Promise<never> }>([
    { how: "rejects", fail: () => Promise.reject(refusal) },
    {
      how: "throws at once",
      fail: () => {
        throw refusal;
      },
    },
  ])("fails as unavailable without the database's own words when the listing $how", async ({ fail }) => {
    const sources = { ...recorded().sources, library: { listWorkflows: fail } };
    const failed = readRunPage(sources, { limit: 1 });
    await expect(failed).rejects.toMatchObject({ code: "unavailable", message: "Database request failed" });
  });

  it("says that runs follow, also when some leave the listing while the page is read", async () => {
    await queueAll({ a: { at: early }, b: { at: middle }, c: { at: middle }, d: { at: middle } });
    const finish = "UPDATE dbos.workflow_status SET status = 'SUCCESS' WHERE created_at = $1";
    const beforeListing = vi.fn(async (index: number) => {
      if (index === 2) {
        await pool.query(finish, [middle]);
      }
    });
    const { sources } = recorded(beforeListing);
    const { runs, next } = await readRunPage(sources, { limit: 1, statuses: ["ENQUEUED"] });
    expect(beforeListing).toHaveBeenCalledTimes(2);
    expect(runs).toHaveLength(1);
    expect(next).toEqual({ createdAt: middle, id: runs[0]?.id });
    const rest = await idsOf({ limit: 1, statuses: ["ENQUEUED"], ...(next && { after: next }) });
    expect(rest).toEqual({ ids: ["a"], next: undefined });
  });

  it.each([
    { page: "the first page", query: { limit: 1 }, ids: ["g"], listings: 1 },
    { page: "a first page that ends inside a millisecond", query: { limit: 2 }, ids: ["g", "f"], listings: 2 },
    { page: "a page after a position", query: { limit: 3, after: "e" }, ids: ["d", "c", "b"], listings: 2 },
    { page: "a page that starts and ends in one", query: { limit: 1, after: "f" }, ids: ["e"], listings: 1 },
    { page: "a page that starts and ends in two", query: { limit: 2, after: "e" }, ids: ["d", "c"], listings: 3 },
    { page: "an empty page", query: { limit: 2, after: "a" }, ids: [], listings: 2 },
  ])("makes $listings listings and at most one read of marks for $page", async ({ query, ids, listings: expected }) => {
    await queueAll({ g: { at: late + 1 }, f: { at: late }, e: { at: late }, d: { at: late } });
    await queueAll({ c: { at: middle }, b: { at: middle }, a: { at: early } });
    const { limit, after } = query;
    const position = { createdAt: after === "a" ? early : late, id: after ?? "" };
    const { sources, listings, statements } = recorded();
    const { runs } = await readRunPage(sources, { limit, ...(after && { after: position }) });
    expect(runs.map(({ id }) => id)).toEqual(ids);
    expect(listings).toHaveLength(expected);
    expect(listings.every(({ limit: most }) => most !== undefined && most <= mostRunsInMillisecond + 1)).toBe(true);
    expect(statements).toHaveLength(ids.length === 0 ? 0 : 1);
  });
});
