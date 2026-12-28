import { expect, test, vi } from "vitest";

import type { JsonObject } from "@quasit/core";

import { apiServer, call, runs, settledRun } from "../support/api-workspace.js";
import { recorded } from "../support/failure-workspace.js";
import { until } from "../support/pull-workspace.js";
import { inference, put, settingsFile, withServer } from "../support/server-workspace.js";

// Start-up can be slow on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

/** `boom` fails as it opens, and either of the failure tasks returns its notice. */
const files = {
  "tasks/boom/task.yaml": inference("refused/model"),
  "tasks/boom/task.md": "Fail.\n",
  "tasks/ops/notify/task.yaml": inference("fake/notify"),
  "tasks/ops/notify/task.md": "Notify.\n",
  "tasks/ops/other/task.yaml": inference("fake/notify"),
  "tasks/ops/other/task.md": "Notify.\n",
};
const rule = "Unknown task at /settings/server/onFailure";
const broken = { path: "/settings/server/onFailure", code: "unknown_task", message: rule };

/** Send the server settings through `PUT /settings`, over the version stored now. */
async function store(port: number, server: JsonObject) {
  const { version, settings } = (await call(port, "GET", "/settings")).json as {
    version: number;
    settings: JsonObject;
  };
  return call(port, "PUT", "/settings", JSON.stringify({ version, settings: { ...settings, server } }));
}

/** Start `boom` through the API and wait until it has failed. */
async function fail(port: number) {
  const { runId } = (await call(port, "POST", "/runs", '{"task":"boom"}')).json as { runId: string };
  await settledRun(port, runId);
  return runId;
}

test("a failure task set through the API receives the next notice, and one changed receives the one after", async () => {
  const { server, port, entries } = await apiServer(files);
  const sent = () => entries.filter(entry => entry.msg === "notification sent").length;
  await fail(port);
  expect((await store(port, { onFailure: "ops/notify" })).status).toBe(200);
  const first = await fail(port);
  await until(() => sent() === 1);
  expect((await store(port, { onFailure: "ops/other" })).status).toBe(200);
  const second = await fail(port);
  await until(() => sent() === 2);
  await server.close({ graceMs: 60_000 });
  const inputs = async (task: string) => (await recorded(server, task)).map(run => run.input);
  const notice = (runId: string) => ({ event: "run failed", task: "boom", runId, code: "unavailable" });
  expect(await inputs("ops/notify")).toEqual([notice(first)]);
  expect(await inputs("ops/other")).toEqual([notice(second)]);
});

test("a server whose settings name a missing failure task starts, lists one problem, logs it once and notifies nothing", async () => {
  const { server, port, entries, workspace } = await apiServer(withServer(files, { onFailure: "ops/missing" }));
  const logged = () => entries.filter(entry => entry.msg === "failure task broken");
  expect(logged()).toEqual([{ level: "error", msg: "failure task broken", code: "unknown_task" }]);
  expect((await call(port, "GET", "/settings")).json).toMatchObject({ version: 1, problems: [broken] });
  await fail(port);
  // Sent back unchanged, the broken failure task is stored, and it is not logged again.
  const kept = await store(port, { onFailure: "ops/missing" });
  expect([kept.status, kept.json]).toMatchObject([200, { version: 2, problems: [broken] }]);
  expect(logged()).toHaveLength(1);
  // Worked out again after a stored document, once the task exists, it works.
  await put(workspace, {
    "tasks/ops/missing/task.yaml": inference("fake/notify"),
    "tasks/ops/missing/task.md": "N.\n",
  });
  expect((await store(port, { onFailure: "ops/missing" })).json).toMatchObject({ version: 3, problems: [] });
  const noticed = await fail(port);
  await until(() => entries.some(entry => entry.msg === "notification sent"));
  await server.close({ graceMs: 60_000 });
  const notified = entries.filter(entry => String(entry.msg).startsWith("notification"));
  expect(notified).toMatchObject([{ msg: "notification sent", event: "run failed", runId: noticed }]);
});

test.each([
  ["new", {}, "ops/missing"],
  ["changed from a task that exists", { onFailure: "ops/notify" }, "ops/missing"],
  ["changed from a missing task", { onFailure: "ops/missing" }, "ops/gone"],
])("a failure task that is %s and names no task is refused by path and rule", async (_, start, onFailure) => {
  const { port, entries } = await apiServer(withServer(files, start));
  const refused = await store(port, { onFailure });
  expect([refused.status, refused.json]).toEqual([400, { code: "invalid", message: rule }]);
  expect(entries).toContainEqual({ level: "error", msg: "settings refused", code: "invalid", reason: rule });
  expect((await call(port, "GET", "/settings")).json).toMatchObject({ version: 1, settings: { server: start } });
  expect(JSON.stringify(entries)).not.toContain(onFailure);
});

/** `files` with the settings given, written as the settings file. */
const settled = (settings: JsonObject) => ({ ...files, [settingsFile]: JSON.stringify(settings) });

test("a connection broken at start-up beside a missing failure task attempts no notification", async () => {
  const api = {
    driver: "http",
    baseUrl: "http://127.0.0.1:9",
    auth: { header: "Authorization", secret: "unset" },
  };
  const { server, entries } = await apiServer(settled({ connections: { api }, server: { onFailure: "ops/missing" } }));
  await server.close({ graceMs: 60_000 });
  expect(entries.map(entry => entry.msg)).toEqual(expect.arrayContaining(["connection broken", "failure task broken"]));
  expect(entries.filter(entry => String(entry.msg).startsWith("notification"))).toEqual([]);
  expect(await runs(server)).toEqual([]);
});

test("a connection a write breaks is reported to the failure task the same write sets", async () => {
  const api = { driver: "http", baseUrl: "http://127.0.0.1:9" };
  const { server, port, workspace } = await apiServer(
    settled({ connections: { api }, server: { onFailure: "ops/notify" } }),
  );
  // A task inside the connection's namespace breaks it once a write works the connections out again.
  await put(workspace, { "tasks/api/inside/task.yaml": inference("fake/notify"), "tasks/api/inside/task.md": "N.\n" });
  expect((await store(port, { onFailure: "ops/other" })).status).toBe(200);
  await server.close({ graceMs: 60_000 });
  const inputs = async (task: string) => (await recorded(server, task)).map(run => run.input);
  expect(await inputs("ops/other")).toEqual([{ event: "connection broken", name: "api", code: "taken_by_task" }]);
  expect(await inputs("ops/notify")).toEqual([]);
});
