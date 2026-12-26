import { type Engine, RunError, type RunHandle, type RunSummary } from "@quasit/core";

import { pendingWork } from "./pending-work.js";
import { code } from "./trigger-poll.js";
import type { LogEntry } from "./trigger-run.js";

/**
 * The whole input of one run of the failure task. It holds no message, payload, item, cursor or setting. A notice about
 * a run or a trigger of a workflow names the workflow by its ID as `workflow` and by its `name`.
 */
export type Notice =
  | { event: "run failed"; task: string; runId: string; code: string; workflow?: string; name?: string }
  | { event: "run refused"; task: string; workflow: string; name: string; runId?: string; code: string }
  | { event: "source failing"; task: string; workflow: string; name: string; source: string; code: string }
  | { event: "run interrupted"; task: string; runId: string; workflow?: string; name?: string }
  | { event: "workflow broken"; workflow: string; name: string; code: string }
  | { event: "connection broken"; name: string; code: string }
  | { event: "pull refused"; code: string; from: string; to?: string };

export interface Notifier {
  /** Start one run of the failure task with the notice, unless none is configured or the notice is about that task. */
  send(notice: Notice): void;
  /**
   * Send `run failed` once if the run ends with any error, including a timeout or a cancellation, naming the workflow
   * that started the run when one did.
   */
  watch(task: string, handle: RunHandle, workflow?: { id: string; name: string }): void;
}

export interface ServerNotifier extends Notifier {
  /** Resolves once every notification already started has been delivered or has failed, and its run has stopped. */
  drain(): Promise<void>;
}

/** The run, the workflow by its ID and name, or both, that a notice is about. */
function subject(notice: Notice) {
  return {
    event: notice.event,
    ...("runId" in notice && { runId: notice.runId }),
    ...("workflow" in notice && { workflow: notice.workflow }),
    ...("name" in notice && { name: notice.name }),
  };
}

/**
 * Report failures by running the failure task `task` names when the notice is sent, if it names one. A notice about
 * that task itself is dropped, so a failing failure task logs its failure and starts nothing more. Every run is handed
 * to `track`, which shutdown waits for, and each notification logs `notification sent` or `notification failed`.
 */
export function failureNotifier(
  engine: Engine,
  task: () => string | undefined,
  log: (entry: LogEntry) => void,
  track: (work: Promise<void>) => void,
): Notifier {
  async function deliver(failureTask: string, notice: Notice) {
    const about = subject(notice);
    let handle: RunHandle;
    try {
      handle = await engine.start(failureTask, notice);
    } catch (error) {
      const own = error instanceof RunError ? { notificationRunId: error.runId } : {};
      log({ level: "error", msg: "notification failed", ...about, ...own, error: code(error) });
      return;
    }
    const notificationRunId = handle.runId;
    track(handle.settled);
    try {
      await handle.result;
      log({ level: "info", msg: "notification sent", ...about, notificationRunId });
    } catch (error) {
      log({ level: "error", msg: "notification failed", ...about, notificationRunId, error: code(error) });
    }
  }
  function send(notice: Notice) {
    const failureTask = task();
    if (failureTask !== undefined && !("task" in notice && notice.task === failureTask))
      track(deliver(failureTask, notice));
  }
  return {
    send,
    watch(task, handle, workflow) {
      const named = workflow && { workflow: workflow.id, name: workflow.name };
      const failed = (error: unknown) => {
        send({ event: "run failed", task, runId: handle.runId, code: code(error), ...named });
      };
      track(handle.result.then(() => undefined, failed));
    },
  };
}

/** The one notifier of a server, for every run it starts, which keeps the notifications that shutdown waits for. */
export function serverNotifier(
  engine: Engine,
  task: () => string | undefined,
  log: (entry: LogEntry) => void,
): ServerNotifier {
  const pending = pendingWork();
  return { ...failureNotifier(engine, task, log, pending.track), drain: pending.drain };
}

/** Notify each run start-up marked as interrupted, with the workflow that started it. A test run is not reported. */
export function notifyInterrupted(notifier: Notifier, interrupted: readonly RunSummary[]) {
  for (const { task, runId, test, workflow: by } of interrupted) {
    const named = by && { workflow: by.id, name: by.name };
    if (!test) notifier.send({ event: "run interrupted", task, runId, ...named });
  }
}
