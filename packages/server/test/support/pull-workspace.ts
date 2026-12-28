import { rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, onTestFinished } from "vitest";

import type { JsonObject } from "@quasit/core";
import { type LogEntry, openServer, type Server } from "@quasit/server";

import { commit } from "../../../../test/git-fixture.js";

import { call } from "./api-workspace.js";
import { echoing, repository } from "./ref-workspace.js";
import { fakeInference, put } from "./server-workspace.js";
import { settingsFile, workflow, workspaceSettings } from "./trigger-workspace.js";

export const manifest = (extra = "", input = "{ type: object }") =>
  `description: Test\ndriver: typescript\ninput: ${input}\noutput: { type: object }\n${extra}`;
const items = "{ type: object, properties: { items: { type: array } } }";

/** The workflow that starts `yearly`. */
export const yearly = workflow("yearly", "yearly", { source: "schedule", with: { cron: "0 0 1 1 *" } });

/** The connection `api` that nothing calls. */
export const api = { driver: "http", baseUrl: "http://127.0.0.1:9" };

/** The settings document of `base`, with `connections` in place of its own. */
export const pullSettings = (connections: JsonObject = { api }) =>
  JSON.stringify({ workflows: [yearly], connections, server: { onFailure: "notify" } });

/**
 * A workspace whose `echo` says `first`, with a failure task `notify`, which the settings name and which returns its
 * notice, a connection `api` that nothing calls and a task `yearly` that the settings start on a schedule that does not
 * fire during a test.
 */
export const base = {
  ...echoing("first"),
  "tasks/notify/task.yaml": manifest(),
  "tasks/notify/task.ts": "export default (input: object) => input;\n",
  "tasks/yearly/task.yaml": manifest("", items),
  "tasks/yearly/task.ts": "export default () => ({});\n",
  [settingsFile]: pullSettings(),
};

/** Wait for a condition that the server's own work changes, failing after 20 seconds. */
export async function until(condition: () => boolean) {
  for (const deadline = Date.now() + 20_000; !condition();) {
    if (Date.now() > deadline) {
      expect.fail("Still waiting for " + condition.toString());
    }
    await sleep(20);
  }
}

/**
 * A server at `main` of a new repository holding `files`, with the API on a free port and the fake inference driver,
 * closed when the test finishes. `prepare` changes the repository before the server opens, and its change is committed.
 * `advance` commits on `main` and `pull` asks the API for a pull.
 */
export async function pullServer(
  files: Record<string, string> = base,
  fake = fakeInference(),
  prepare?: (root: string) => void,
) {
  const { root, head: first } = await repository(files);
  // A step such as adding a submodule, committed before the server opens.
  const head = prepare ? (prepare(root), commit(root)) : first;
  const entries: LogEntry[] = [];
  const server: Server = await openServer({
    workspace: root,
    ref: "main",
    memory: true,
    ...(await workspaceSettings(root)),
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fake.driver),
    log: entry => entries.push(entry),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  const port = server.apiPort ?? 0;
  /** Commit `changed` on `main`, after removing the paths in `removed`, and return the new commit. */
  async function advance(changed: Record<string, string>, removed: readonly string[] = []) {
    for (const path of removed) {
      await rm(join(root, path), { recursive: true, force: true });
    }
    await put(root, changed);
    return commit(root);
  }
  const pull = (body = "") => call(port, "POST", "/pull", body);
  const seen = (msg: string) => entries.filter(entry => entry.msg === msg);
  /** The input of the failure task's run that reported a `pull refused` notice, once it has been sent. */
  async function notified(): Promise<JsonObject | undefined> {
    await until(() => seen("notification sent").some(entry => entry.event === "pull refused"));
    const sent = seen("notification sent").find(entry => entry.event === "pull refused");
    const trace = await server.engine.runs.read(String(sent?.notificationRunId));
    const started = trace?.events[0] as { input?: { value?: JsonObject } } | undefined;
    return started?.input?.value;
  }
  /** Expect the server to run `head` exactly as it did at start-up. */
  async function unchanged(tasks = 3) {
    expect({ commit: server.commit, tasks: server.tasks, workflows: server.workflows }).toEqual({
      commit: head,
      tasks,
      workflows: 1,
    });
    await expect(server.engine.invoke("echo", {})).resolves.toMatchObject({ output: { from: "first" } });
  }
  return { root, head, server, entries, port, fake, advance, pull, seen, notified, unchanged };
}
