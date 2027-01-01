import { onTestFinished } from "vitest";

import { keepTelling, type Telling } from "../../../dist/runs/notices/telling.js";
import { notificationOf } from "../../../dist/saved/start/notification.js";
import type { Requesting } from "../../../src/saved/start/request.js";
import { completed } from "../durable/saves.js";

import { runningWorkspace, type RunningWorkspace } from "./run-host.js";

/** As `runningWorkspace`, whose failure task sends each notice as a letter. */
export async function tellingWorkspace(...installation: Parameters<typeof runningWorkspace>) {
  const workspace = await runningWorkspace(...installation);
  const server = { op: "setServer", limits: {}, captureConversation: false, maxSessions: null };
  await workspace.installing({ ...server, failureTaskId: workspace.taskOf("notify") });
  return workspace;
}

/** Edit the saved version of a task, have that live, and answer the version that it then has. */
export async function republished(
  { proven, publish, save, taskOf }: RunningWorkspace,
  { name, versionId }: { readonly name: string; readonly versionId: string },
  edit: object,
) {
  const taskId = taskOf(name);
  const { result } = completed(await save({ versions: [{ taskId, versionId }], edits: [{ ...edit, taskId }] }));
  await publish(await proven(undefined, result.draftId));
  return result.tasks.find(task => task.taskId === taskId)?.versionId ?? "";
}

/** What the server that starts runs with this tells of failures with. */
export const tellingWith = (requesting: Requesting, library: Telling["library"]): Omit<Telling, "log"> => ({
  ...{ ...requesting, library, builtins: () => Promise.resolve([]), prepare: notificationOf(requesting) },
});

/** Tell of the failures until the test finishes, with a log that throws, which is to stop nothing. */
export function telling(given: Omit<Telling, "log">) {
  const log: Record<string, unknown>[] = [];
  const notices = keepTelling({
    ...given,
    log: entry => {
      log.push(entry);
      throw new Error("No room for a line");
    },
  });
  onTestFinished(() => notices.close());
  return { ...notices, log };
}

/** The letters that tell of the run. */
export const lettersOf = ({ server }: RunningWorkspace, runId: string) =>
  server.calls.map(({ input }) => input).filter(input => input.runId === runId);

/** In one moment, how many failures are stored, of how many it is decided if anybody is told, and the ends not seen. */
export async function failureCounts({ pool }: RunningWorkspace) {
  const { rows } = await pool.query(`SELECT (SELECT count(*)::int FROM quasit_failure_event) AS stored,
    (SELECT count(*)::int FROM quasit_notice) AS decided,
    (SELECT count(*)::int FROM quasit_run_admission WHERE ended_seen_at IS NULL) AS unseen`);
  return rows[0] as { stored: number; decided: number; unseen: number };
}
