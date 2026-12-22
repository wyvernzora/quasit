import { describe, expect, it, onTestFinished, vi } from "vitest";

import type { Server } from "@quasit/server";

import { asAdmin, withPostgres } from "../../store-postgres/test/database.js";

import { callTool, keyValueFiles } from "./key-value-workspace.js";
import { invocation } from "./lease-workspace.js";
import { triggerServer } from "./trigger-workspace.js";

// Every call starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** The same cases with entries in memory and in the database. `open` serves `keyValueFiles` with no entries kept. */
function keyValueCases(open: () => Promise<Server>) {
  it("reads back what it saved, tells a saved null from nothing, overwrites and deletes", async () => {
    const server = await open();
    expect((await callTool(server, "get", { key: "missing" })).output).toEqual({ found: false });
    const value = { seen: [1, "two", { three: true }] };
    expect((await callTool(server, "set", { key: "item", value })).output).toEqual({});
    expect((await callTool(server, "get", { key: "item" })).output).toEqual({ found: true, value });
    await callTool(server, "set", { key: "nothing", value: null });
    expect((await callTool(server, "get", { key: "nothing" })).output).toEqual({ found: true, value: null });
    await callTool(server, "set", { key: "item", value: "replaced" });
    expect((await callTool(server, "get", { key: "item" })).output).toEqual({ found: true, value: "replaced" });
    expect((await callTool(server, "delete", { key: "item" })).output).toEqual({});
    expect((await callTool(server, "get", { key: "item" })).output).toEqual({ found: false });
    expect((await callTool(server, "delete", { key: "item" })).output).toEqual({});
    const { runId } = await callTool(server, "get", { key: "nothing" });
    expect(await invocation(server, runId, "kv/get")).toMatchObject({
      started: { driver: "host", input: { value: { namespace: "notes", key: "nothing" } } },
      finished: { status: "succeeded", output: { value: { found: true, value: null } } },
    });
  });

  it("forgets an entry once its time-to-live has passed, and keeps one set again without a time-to-live", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const server = await open();
    await callTool(server, "set", { key: "brief", value: 1, ttlSeconds: 60 });
    await callTool(server, "set", { key: "kept", value: 2, ttlSeconds: 60 });
    await callTool(server, "set", { key: "kept", value: 3 });
    vi.setSystemTime(Date.now() + 59_999);
    expect((await callTool(server, "get", { key: "brief" })).output).toEqual({ found: true, value: 1 });
    vi.setSystemTime(Date.now() + 1);
    expect((await callTool(server, "get", { key: "brief" })).output).toEqual({ found: false });
    expect((await callTool(server, "list", {})).output).toEqual({ entries: [{ key: "kept", value: 3 }] });
    vi.setSystemTime(Date.now() + 365 * 86_400_000);
    expect((await callTool(server, "get", { key: "kept" })).output).toEqual({ found: true, value: 3 });
  });

  it("lists by prefix in code point order, a hundred at a time unless a limit is given", async () => {
    const server = await open();
    // In JavaScript's default order the astral key would come before the one at U+FF5E.
    const keys = ["n/b", "n/\u{10000}", "n/a", "m/a", "n/～", "n", "n/a/1"];
    await server.engine.invoke("seed", { keys });
    const ordered = ["n/a", "n/a/1", "n/b", "n/～", "n/\u{10000}"].map(key => ({ key, value: keys.indexOf(key) }));
    expect((await callTool(server, "list", { prefix: "n/" })).output).toEqual({ entries: ordered });
    expect((await callTool(server, "list", { prefix: "n/", limit: 2 })).output).toEqual({
      entries: [
        { key: "n/a", value: 2 },
        { key: "n/a/1", value: 6 },
      ],
      next: "n/a/1",
    });
    // Exactly as many entries as the limit remain after `after`, so no next.
    const rest = await callTool(server, "list", { prefix: "n/", after: "n/a/1", limit: 3 });
    expect(rest.output).toEqual({ entries: ordered.slice(2) });
    const many = Array.from({ length: 101 }, (_, i) => "many/" + String(i).padStart(3, "0"));
    await server.engine.invoke("seed", { keys: many });
    const first = (await callTool(server, "list", { prefix: "many/" })).output as { entries: unknown[]; next?: string };
    expect(first.entries).toHaveLength(100);
    expect(first.next).toBe("many/099");
  });

  it("pages through every key exactly once by passing next as after", async () => {
    const server = await open();
    const keys = Array.from({ length: 23 }, (_, i) => "page/" + String(i).padStart(2, "0"));
    await server.engine.invoke("seed", { keys: [...keys].reverse() });
    const { pages } = (await server.engine.invoke("pages", { prefix: "page/", limit: 5 })).output as {
      pages: { entries: { key: string }[]; next?: string }[];
    };
    expect(pages.map(page => page.entries.length)).toEqual([5, 5, 5, 5, 3]);
    expect(pages.flatMap(page => page.entries.map(entry => entry.key))).toEqual(keys);
    expect(pages.map(page => page.next)).toEqual(["page/04", "page/09", "page/14", "page/19", undefined]);
  });

  it("pages through 1,001 entries at the largest limit, with next after the first page only", async () => {
    const server = await open();
    const keys = Array.from({ length: 1001 }, (_, i) => "max/" + String(i).padStart(4, "0"));
    // A TypeScript task makes at most 128 calls, so the keys are set over several runs.
    for (let start = 0; start < keys.length; start += 100)
      await server.engine.invoke("seed", { keys: keys.slice(start, start + 100) });
    const { pages } = (await server.engine.invoke("pages", { prefix: "max/", limit: 1000 })).output as {
      pages: { entries: { key: string }[]; next?: string }[];
    };
    expect(pages.map(page => page.entries.length)).toEqual([1000, 1]);
    expect(pages.map(page => page.next)).toEqual(["max/0999", undefined]);
    expect(pages.flatMap(page => page.entries.map(entry => entry.key))).toEqual(keys);
  });
}

/** Set a key, close the server, and return what reading it gives on a new server opened the same way. */
async function getAcrossRestart(url?: string) {
  const options = url ? { url } : {};
  const first = await triggerServer(keyValueFiles, options);
  await callTool(first.server, "set", { key: "restart", value: "kept" });
  await first.server.close({ graceMs: 0 });
  const second = await triggerServer(keyValueFiles, { ...options, workspace: first.workspace });
  return (await callTool(second.server, "get", { key: "restart" })).output;
}

describe("key-value tools with entries in memory", () => {
  keyValueCases(async () => (await triggerServer(keyValueFiles)).server);

  it("loses its entries when the server closes", async () => {
    expect(await getAcrossRestart()).toEqual({ found: false });
  });
});

withPostgres("key-value tools with entries in Postgres", (url, database) => {
  keyValueCases(async () => {
    const { server } = await triggerServer(keyValueFiles, { url: url() });
    await asAdmin("TRUNCATE quasit_kv", database);
    return server;
  });

  it("keeps its entries in the database across a restart", async () => {
    expect(await getAcrossRestart(url())).toEqual({ found: true, value: "kept" });
  });
});
