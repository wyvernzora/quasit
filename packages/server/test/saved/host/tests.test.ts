import { setTimeout } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import { decisions } from "../../support/durable/decisions.js";
import { carryingOut, changingIds, input, queued, runningWorkspace, startOf } from "../../support/saved/run-host.js";
import { id } from "../../support/saved/saving.js";
import { storeId } from "../../support/saved/starting.js";
import { provenTest } from "../../support/saved/test-starts.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

withPostgres("a test of saved tasks", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each([
    { what: "calls a connection that it may call", isLive: true, sent: { got: input }, calls: 1 },
    { what: "asks nothing of one that is answered", isLive: false, sent: { sent: "mock" }, calls: 0 },
  ])("$what, on a key-value store of its own", async ({ isLive, sent, calls }) => {
    const workspace = await runningWorkspace(url(), opening);
    const { keyValues, mailId, server, taskOf } = workspace;
    await keyValues.set("notes", "k", "as before");
    const send = { kind: "connection", id: id(mailId), tool: "send" } as const;
    const own = [storeId, changingIds["kv/set"]].map(toolId => ({ kind: "builtin", id: toolId }) as const);
    const test = await provenTest(workspace, {
      root: taskOf("errand"),
      may: { live: [...own, ...(isLive ? [send] : [])], modelGrants: [] },
      given: { input, answers: isLive ? [] : [{ target: send, kind: "mock", output: sent }] },
    });
    const runId = await queued(workspace, test);
    const { output } = await carryingOut(workspace);
    const kept = { found: true, value: { n: 1 } };
    await expect(output(runId)).resolves.toEqual({ child: input, sent, kept });
    expect(server.calls).toHaveLength(calls);
    expect(server.asked() > 0).toBe(isLive);
    await expect(keyValues.get("notes", "k")).resolves.toMatchObject({ value: "as before" });
  });

  it.each([
    { what: "before a call", run: "test" },
    { what: "while a call waits", run: "test", at: ["onList", 3] as const },
    { what: "before a call", run: "live run" },
  ])("calls no connection of a $run once its lease is over $what", async ({ run, at }) => {
    const workspace = await runningWorkspace(url(), opening);
    const { mailId, server, taskOf } = workspace;
    const live = [
      { kind: "builtin", id: changingIds["lease/claim"] },
      { kind: "connection", id: id(mailId), tool: "send" },
    ] as const;
    const given = { root: taskOf("lent"), may: { live, modelGrants: [] }, given: { input, answers: [] } };
    const start = run === "test" ? await provenTest(workspace, given) : startOf(workspace, "lent");
    const runId = await queued(workspace, start);
    server.meanwhile(() => setTimeout(3_100), at);
    const { output } = await carryingOut(workspace);
    await expect(output(runId)).resolves.toEqual({ first: "sent", second: "lease_lost" });
    expect(server.calls).toHaveLength(1);
  });
});
