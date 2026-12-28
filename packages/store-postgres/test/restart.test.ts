import { randomBytes } from "node:crypto";

import { expect, it } from "vitest";

import type { RunEvent } from "@quasit/core";
import { openPostgres } from "@quasit/store-postgres";

import { limits, withPostgres } from "./database.js";

withPostgres("reopening the database", url => {
  it("keeps history and trigger state across close and a new open", async () => {
    const ended = { runId: "ended", task: "example", startedAt: 1 };
    const open = { runId: "open", task: "example", startedAt: 2 };
    const retry = { type: "retry", at: 2, invocationId: "root", reason: "provider" } satisfies RunEvent;
    const end = { type: "ended", at: 3, status: "succeeded" } satisfies RunEvent;
    const root = {
      type: "started",
      at: 2,
      invocationId: "root",
      position: 0,
      name: "example",
      driver: "typescript",
    } satisfies RunEvent;
    const child = { ...root, at: 3, invocationId: "child", parentId: "root", name: "child" } satisfies RunEvent;
    const state = { cursor: { after: "x" }, polledAt: 4 };

    const before = await openPostgres(url(), limits);
    await before.runs.create(ended);
    await before.runs.append(ended.runId, retry);
    await before.runs.append(ended.runId, end);
    await before.runs.create(open);
    await before.runs.append(open.runId, root);
    await before.runs.append(open.runId, child);
    await before.triggers.set("flow#schedule", state);
    await before.close();

    const after = await openPostgres(url(), limits);
    try {
      expect(await after.runs.read(ended.runId)).toEqual({
        ...ended,
        status: "succeeded",
        endedAt: end.at,
        events: [retry, end],
      });
      expect(await after.runs.read(open.runId)).toEqual({ ...open, status: "running", events: [root, child] });
      expect(await after.triggers.get("flow#schedule")).toEqual(state);
      expect(await after.runs.interruptUnfinished()).toEqual([{ ...open, status: "interrupted" }]);
      // An interrupted run reads back with every event it had, the root's before its child's.
      expect(await after.runs.read(open.runId)).toEqual({ ...open, status: "interrupted", events: [root, child] });
      const summaries = [];
      for await (const summary of after.runs.list()) {
        summaries.push(summary);
      }
      expect(summaries).toEqual([
        { ...open, status: "interrupted" },
        { ...ended, status: "succeeded", endedAt: end.at },
      ]);
    } finally {
      await after.close();
    }
  });

  it("keeps the workflow of a run's header across close and a new open", async () => {
    const workflow = { id: "0d9c1f0e-6f0b-4c53-9a54-2f0c8b7e1a11", name: "tickets-quick" };
    const run = { runId: "named", task: "example", startedAt: 1, workflow };
    const before = await openPostgres(url(), limits);
    await before.runs.create(run);
    await before.close();

    const after = await openPostgres(url(), limits);
    try {
      expect(await after.runs.read(run.runId)).toEqual({ ...run, status: "running", events: [] });
      const summaries = [];
      for await (const summary of after.runs.list()) {
        summaries.push(summary);
      }
      expect(summaries).toContainEqual({ ...run, status: "running" });
    } finally {
      await after.close();
    }
  });

  it("keeps a lease across close and a new open", async () => {
    const before = await openPostgres(url(), limits);
    expect(await before.leases.claim(["item-1", "item-2"], 3600, 2)).toEqual([true, true]);
    await before.leases.release(["item-2"]);
    await before.close();

    const after = await openPostgres(url(), limits);
    try {
      expect(await after.leases.claim(["item-1", "item-2"], 3600, 2)).toEqual([false, true]);
    } finally {
      await after.close();
    }
  });

  it("keeps key-value entries across close and a new open", async () => {
    const before = await openPostgres(url(), limits);
    await before.keyValues.set("flow", "seen/item-1", { at: 1 });
    await before.keyValues.set("flow", "seen/item-2", [true], 3600);
    await before.close();

    const after = await openPostgres(url(), limits);
    try {
      expect(await after.keyValues.list("flow", { prefix: "seen/", limit: 10 })).toEqual([
        { key: "seen/item-1", value: { at: 1 } },
        { key: "seen/item-2", value: [true] },
      ]);
    } finally {
      await after.close();
    }
  });

  it("keeps secrets across close and a new open with the same key, and opens none without one", async () => {
    const secretKey = randomBytes(32);
    const before = await openPostgres(url(), { ...limits, secretKey });
    await before.secrets?.set("tickets-token", "Bearer made-up-restart");
    await before.close();

    const keyless = await openPostgres(url(), limits);
    expect(keyless.secrets).toBeUndefined();
    await keyless.close();
    const after = await openPostgres(url(), { ...limits, secretKey });
    try {
      expect(await after.secrets?.values()).toEqual(new Map([["tickets-token", "Bearer made-up-restart"]]));
    } finally {
      await after.close();
    }
  });
});
