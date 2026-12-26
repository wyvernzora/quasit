import { expect, test, vi } from "vitest";

import type { JsonObject, RunEvent } from "@quasit/core";

import { call, settledRun } from "./api-workspace.js";
import { fakeTask, settingsFile, triggerFiles, triggerServer } from "./trigger-workspace.js";

vi.setConfig({ testTimeout: 60_000 });

const base = { "tasks/echo/task.yaml": fakeTask("echo"), "tasks/echo/task.md": "Echo.\n" };
/** A source `claim` and a workflow polling it every second, which would register in a base workspace. */
const triggered = triggerFiles({ ticker: "[{ source: claim, every: 1 }]" });
const handlers = { claim: () => ({ items: [{ id: 1 }] }) };

test("the trigger files register a working trigger when the workspace itself holds them", async () => {
  const t = await triggerServer({ ...base, ...triggered }, { handlers });
  expect(t.server.workflows).toBe(1);
  await t.until(() => t.calls("claim") > 0 && t.calls("ticker") > 0);
});

test("a trigger an overlaid task declares never registers and its source is never invoked", async () => {
  const t = await triggerServer(base, { handlers, overlays: true });
  const port = t.server.apiPort ?? 0;
  const tasks = Object.fromEntries(Object.entries(triggered).filter(([path]) => path !== settingsFile));
  const declared = fakeTask("ticker", { extra: "triggers: [{ source: claim, every: 1 }]\n" });
  const overlay = { ...tasks, "workflows/ticker/task.yaml": declared };
  const body = JSON.stringify({ task: "ticker", input: { items: [] }, test: {}, overlay });
  const started = await call(port, "POST", "/runs", body);
  expect(started.status).toBe(202);
  const { runId } = started.json as { runId: string };
  const { run, events } = (await settledRun(port, runId)).json as { run: JsonObject; events: RunEvent[] };
  expect(run).toMatchObject({ status: "succeeded", test: true });
  expect(events.filter(event => event.type === "started").map(event => event.name)).toEqual(["ticker"]);
  expect(t.calls("ticker")).toBe(1);
  expect(t.calls("claim")).toBe(0);
  expect(t.server.workflows).toBe(0);
});
