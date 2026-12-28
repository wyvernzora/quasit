import { readdir } from "node:fs/promises";

import { expect, onTestFinished } from "vitest";

import { type LogEntry, openServer, type Server } from "@quasit/server";

import { fakeInference } from "../support/server-workspace.js";
import { settingsFile, settingsOf, workflow, workspaceSettings } from "../support/trigger-workspace.js";

const object = "{ type: object }";
const items = "{ type: object, properties: { items: { type: array } }, required: [items] }";
const typescript = (input: string, output: string, extra = "") =>
  `description: Test task\ndriver: typescript\ninput: ${input}\noutput: ${output}\n${extra}`;

/**
 * A source that returns its cursor, or 0 without one, as its only item and that plus one as the next cursor, polled
 * every `every` seconds by the workflow `flow#claim`, and its task `flow`, which returns its items.
 */
export function countingFiles(every: number) {
  return {
    "tasks/claim/task.yaml": typescript(object, items),
    "tasks/claim/task.ts":
      "export default ({ cursor }: { cursor?: number }) => ({ items: [cursor ?? 0], cursor: (cursor ?? 0) + 1 });\n",
    "tasks/flow/task.yaml": typescript(items, object),
    "tasks/flow/task.ts": "export default ({ items }: { items: unknown[] }) => ({ items });\n",
    [settingsFile]: settingsOf([workflow("flow#claim", "flow", { source: "claim", every })]),
  };
}

/**
 * Open a server on the database, closed when the test finishes, with the workspace's settings document stored first.
 * `seen(msg)` counts the log entries of that `msg`.
 */
export async function databaseServer(workspace: string, url: string) {
  await workspaceSettings(workspace, url);
  const entries: LogEntry[] = [];
  const server: Server = await openServer({
    workspace,
    env: { DATABASE_URL: url },
    inference: () => Promise.resolve(fakeInference().driver),
    log: entry => entries.push(entry),
  });
  onTestFinished(() => server.close({ graceMs: 0 }));
  const seen = (msg: string) => entries.filter(entry => entry.msg === msg).length;
  /** Waits up to `timeout` ms for `count` entries of `msg`. */
  const until = (msg: string, count = 1, timeout = 5_000) =>
    expect.poll(() => seen(msg), { timeout, interval: 20 }).toBeGreaterThanOrEqual(count);
  return { server, entries, seen, until };
}

/** Every path under the directory, relative to it. */
export const tree = (path: string) => readdir(path, { recursive: true }).then(entries => entries.sort());
