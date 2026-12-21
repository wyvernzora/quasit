import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, expect, test } from "vitest";

import { filesystemRunStore } from "@quasit/history";

import { runWorkspace } from "./run-workspace.js";

const main = fileURLToPath(new URL("../dist/main.js", import.meta.url));

const object = "{ type: object }";
const items = "{ type: object, properties: { items: { type: array } }, required: [items] }";
const typescript = (input: string, output: string, extra = "") =>
  `description: Test task\ndriver: typescript\ninput: ${input}\noutput: ${output}\n${extra}`;

/** A source that always returns one item, a workflow it triggers every second that never finishes, and a failure task. */
const files = {
  "quasit.yaml": "onFailure: notify\n",
  "tasks/claim/task.yaml": typescript(object, items),
  "tasks/claim/task.ts": "export default () => ({ items: [1] });\n",
  "tasks/flow/task.yaml": typescript(items, object, "triggers: [{ source: claim, every: 1 }]\n"),
  "tasks/flow/task.ts": "export default () => new Promise(() => undefined);\n",
  "tasks/notify/task.yaml": typescript(object, object),
  "tasks/notify/task.ts": "export default () => ({});\n",
};

const started: ChildProcess[] = [];

afterEach(() => {
  // Also after a failed assertion, no server outlives its test.
  for (const child of started.splice(0))
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
});

/** Start the built server on the workspace. `next(msg)` resolves with the first line of that `msg` from now on. */
function serve(workspace: string) {
  const child = spawn(process.execPath, [main, "serve", "--workspace", workspace, "--grace-seconds", "0"], {
    env: { HOME: workspace },
    stdio: ["ignore", "pipe", "pipe"],
  });
  started.push(child);
  const lines: Record<string, unknown>[] = [];
  const waiting: { msg: string; resolve: (line: Record<string, unknown>) => void }[] = [];
  let buffer = "";
  child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const line = JSON.parse(buffer.slice(0, end)) as Record<string, unknown>;
      buffer = buffer.slice(end + 1);
      lines.push(line);
      for (const waiter of waiting.filter(entry => entry.msg === line.msg)) {
        waiting.splice(waiting.indexOf(waiter), 1);
        waiter.resolve(line);
      }
    }
  });
  const exited = once(child, "exit");
  /** Fails after five seconds, naming what it waited for and the lines so far. */
  function next(msg: string) {
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`No ${msg} line within 5 s after ${JSON.stringify(lines)}`));
      }, 5000);
      waiting.push({
        msg,
        resolve: line => {
          clearTimeout(timer);
          resolve(line);
        },
      });
    });
  }
  /** Ends the server with the signal and waits, at most five seconds, for the process to exit. */
  async function stop(signal: NodeJS.Signals) {
    child.kill(signal);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`The server did not exit within 5 s of ${signal}`));
      }, 5000);
    });
    try {
      await Promise.race([exited, late]);
    } finally {
      clearTimeout(timer);
    }
  }
  return { child, lines, next, stop };
}

/** The runs of the failure task that the workspace's history holds for the run, with their inputs. */
async function reports(workspace: string, runId: string) {
  const store = filesystemRunStore(workspace);
  const found: { notificationRunId: string; input: unknown }[] = [];
  for await (const summary of store.list()) {
    if (summary.task !== "notify") continue;
    const first = (await store.read(summary.runId))?.events[0];
    const input = first?.type === "started" ? first.input?.value : undefined;
    if ((input as { runId?: unknown } | undefined)?.runId === runId)
      found.push({ notificationRunId: summary.runId, input });
  }
  return found;
}

test("a run cut off by SIGKILL is reported as interrupted by the next server, and only once", async () => {
  const workspace = await runWorkspace(files);
  const first = serve(workspace);
  const { runId } = await first.next("run started");
  await first.stop("SIGKILL");
  expect(first.child.signalCode).toBe("SIGKILL");
  expect((await filesystemRunStore(workspace).read(String(runId)))?.status).toBe("interrupted");

  const second = serve(workspace);
  // Both waits are attached at once, so a run that prints neither line fails the test with both timeouts handled.
  const [, sent] = await Promise.all([second.next("ready"), second.next("notification sent")]);
  expect(sent).toEqual({
    level: "info",
    msg: "notification sent",
    event: "run interrupted",
    runId,
    notificationRunId: (await reports(workspace, String(runId)))[0]?.notificationRunId,
  });
  await stat(join(workspace, "history", String(runId), "interrupted"));
  await second.stop("SIGTERM");
  expect(second.child.exitCode).toBe(0);
  expect((await reports(workspace, String(runId))).map(report => report.input)).toStrictEqual([
    { event: "run interrupted", workflow: "flow", runId },
  ]);

  const third = serve(workspace);
  await third.next("ready");
  await third.stop("SIGTERM");
  expect(third.child.exitCode).toBe(0);
  expect(third.lines.filter(line => line.event === "run interrupted")).toEqual([]);
  expect(await reports(workspace, String(runId))).toHaveLength(1);
}, 30000);
