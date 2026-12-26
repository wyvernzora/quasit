import { expect, test } from "vitest";

import { codes, type JsonObject } from "@quasit/core";

import { labelValues, sample, scrapeUntil } from "./metrics-workspace.js";
import { connectionSettings } from "./server-workspace.js";
import {
  fakeTask,
  itemsOutput,
  named,
  settingsFile,
  triggerServer,
  workflowId,
  workflowSettings,
} from "./trigger-workspace.js";

const items = "{ type: object, properties: { items: { type: array } }, required: [items] }";

/** Source tasks named after their handlers, and one workflow per trigger YAML, all on the fake driver. */
function files(sources: string[], workflows: Record<string, string>) {
  const all: Record<string, string> = {};
  for (const source of sources) {
    all[`tasks/${source}/task.yaml`] = fakeTask(source, { output: itemsOutput });
    all[`tasks/${source}/task.md`] = "Poll.\n";
  }
  for (const name of Object.keys(workflows)) {
    all[`tasks/${name}/task.yaml`] = fakeTask(name, { input: items });
    all[`tasks/${name}/task.md`] = "Handle.\n";
  }
  all[settingsFile] = workflowSettings(workflows);
  return all;
}

const polls = (name: string, outcome: string) =>
  ["quasit_trigger_polls_total", { workflow: workflowId(name), outcome }] as const;

test("polls are counted by workflow and outcome, and a poll is not a run", async () => {
  const workspace = files(["full", "none", "broken"], {
    a: "[{ source: full, every: 3600 }]",
    b: "[{ source: none, every: 3600 }]",
    c: "[{ source: broken, every: 3600 }]",
  });
  const { server, until, count } = await triggerServer(workspace, {
    healthPort: true,
    handlers: {
      full: () => ({ items: [1] }),
      none: () => ({ items: [] }),
      broken: () => {
        throw new Error("Down");
      },
    },
  });
  await until(() => count("poll failed") === 1 && count("run finished") === 1);
  const port = server.healthPort ?? 0;
  const text = await scrapeUntil(port, got =>
    [polls("a#full", "items"), polls("b#none", "empty"), polls("c#broken", "failed")].every(
      ([name, labels]) => sample(got, name, labels) === 1,
    ),
  );
  expect(labelValues(text, "quasit_trigger_polls_total", "workflow")).toEqual(
    new Set(["a#full", "b#none", "c#broken"].map(workflowId)),
  );
  expect(labelValues(text, "quasit_trigger_polls_total", "outcome")).toEqual(new Set(["items", "empty", "failed"]));
  // Only the workflow's run is a run. The polls of its source and of the other two sources are not.
  expect(labelValues(text, "quasit_runs_total", "task")).toEqual(new Set(["a"]));
  expect(sample(text, "quasit_runs_total", { task: "a", outcome: "succeeded" })).toBe(1);
});

test("a poll that times out is counted as failed at once, while its source still runs", async () => {
  const stuck = Promise.withResolvers<{ items: [] }>();
  const workspace = files([], { flow: "[{ source: slow, every: 3600 }]" });
  workspace["tasks/slow/task.yaml"] = fakeTask("slow", { output: itemsOutput, extra: "limits: { timeoutMs: 50 }\n" });
  workspace["tasks/slow/task.md"] = "Poll.\n";
  const { server, until, entries } = await triggerServer(workspace, {
    healthPort: true,
    handlers: { slow: () => stuck.promise },
  });
  try {
    await until(() => entries.some(entry => entry.msg === "poll failed"));
    expect(entries).toEqual([{ level: "error", msg: "poll failed", ...named("flow#slow"), error: codes.timeout }]);
    // The handler ignores the abort, so the source's execution has not stopped.
    const text = await scrapeUntil(server.healthPort ?? 0, got => sample(got, ...polls("flow#slow", "failed")) === 1);
    expect(labelValues(text, "quasit_trigger_polls_total", "outcome")).toEqual(new Set(["failed"]));
  } finally {
    stuck.resolve({ items: [] });
  }
});

test("a tick whose trigger store fails is counted as a failed poll", async () => {
  const store = { get: () => Promise.reject(new Error("Down")), set: () => Promise.resolve() };
  const workspace = files(["full"], { flow: "[{ source: full, every: 3600 }]" });
  const { server, until, entries, calls } = await triggerServer(workspace, { healthPort: true, store });
  await until(() => entries.length === 1);
  expect(entries).toEqual([{ level: "error", msg: "poll failed", ...named("flow#full"), error: codes.internal }]);
  const text = await scrapeUntil(server.healthPort ?? 0, got => sample(got, ...polls("flow#full", "failed")) === 1);
  expect(labelValues(text, "quasit_trigger_polls_total", "outcome")).toEqual(new Set(["failed"]));
  expect(calls("full")).toBe(0);
});

const planted = {
  secret: "planted-secret-0b7e",
  host: "planted-host-5c1e",
  item: "planted-item-4d2b",
  payload: "planted-payload-9e7a",
  cursor: "planted-cursor-1f0c",
  setting: "planted-setting-3b8d",
  message: "planted-message-6a2c",
};

test("the exposition holds no secret, connection setting, item, payload, cursor, setting, message or run ID", async () => {
  const flows = files(["claim"], { flow: `[{ source: claim, every: 3600, with: { queue: ${planted.setting} } }]` });
  const { workflows } = JSON.parse(flows[settingsFile] ?? "{}") as { workflows: JsonObject[] };
  const tickets = `tickets:\n  driver: http\n  baseUrl: https://${planted.host}.invalid/api\n  auth: { header: Authorization, secret: QUASIT_SECRET_PLANTED_TOKEN }\n`;
  const workspace = { ...flows, [settingsFile]: connectionSettings(tickets, workflows) };
  const { server, until, count, entries, inputs } = await triggerServer(workspace, {
    healthPort: true,
    env: { QUASIT_SECRET_PLANTED_TOKEN: planted.secret },
    handlers: {
      claim: () => ({ items: [{ id: planted.item, body: planted.payload }], cursor: planted.cursor }),
      flow: () => {
        throw new Error(planted.message);
      },
    },
  });
  await until(() => count("run finished") === 1);
  // The planted item reached the workflow's run, so it flowed through everything the run is counted by.
  expect(inputs.flow).toEqual([{ items: [{ id: planted.item, body: planted.payload }] }]);
  const runIds = entries.flatMap(entry => (typeof entry.runId === "string" ? [entry.runId] : []));
  expect(runIds.length).toBeGreaterThan(0);
  const text = await scrapeUntil(
    server.healthPort ?? 0,
    got => sample(got, "quasit_runs_total", { task: "flow", outcome: "failed" }) === 1,
  );
  for (const value of [...Object.values(planted), ...runIds, "QUASIT_SECRET_PLANTED_TOKEN", "https://", "tickets"])
    expect(text).not.toContain(value);
});
