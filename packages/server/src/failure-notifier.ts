import { type Engine, RunError, type RunHandle } from "@quasit/core";

import { pendingWork } from "./pending-work.js";
import { code } from "./trigger-poll.js";
import type { LogEntry } from "./trigger-run.js";

/** The whole input of one run of the failure task. It holds no message, payload, item, cursor or setting. */
export type Notice =
  | { event: "run failed"; workflow: string; runId: string; code: string }
  | { event: "run refused"; workflow: string; trigger: string; runId?: string; code: string }
  | { event: "source failing"; workflow: string; trigger: string; source: string; code: string }
  | { event: "run interrupted"; workflow: string; runId: string }
  | { event: "pull refused"; code: string; from: string; to?: string };

export interface Notifier {
  /** Start one run of the failure task with the notice, unless none is configured or the notice is about that task. */
  send(notice: Notice): void;
  /** Send `run failed` once if the run ends with any error, including a timeout or a cancellation. */
  watch(workflow: string, handle: RunHandle): void;
}

export interface ServerNotifier extends Notifier {
  /** Resolves once every notification already started has been delivered or has failed, and its run has stopped. */
  drain(): Promise<void>;
}

/** The run, the trigger, or both, that a notice is about. */
function subject(notice: Notice) {
  return {
    event: notice.event,
    ...("runId" in notice && { runId: notice.runId }),
    ...("trigger" in notice && { trigger: notice.trigger }),
  };
}

/**
 * Report failures by running the workspace's failure task, `task`. A notice about that task itself is dropped, so a
 * failing failure task logs its failure and starts nothing more. Every run is handed to `track`, which shutdown waits
 * for, and each notification logs `notification sent` or `notification failed`.
 */
export function failureNotifier(
  engine: Engine,
  task: string | undefined,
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
    if (task !== undefined && !("workflow" in notice && notice.workflow === task)) track(deliver(task, notice));
  }
  return {
    send,
    watch(workflow, handle) {
      const failed = (error: unknown) => {
        send({ event: "run failed", workflow, runId: handle.runId, code: code(error) });
      };
      track(handle.result.then(() => undefined, failed));
    },
  };
}

/** The one notifier of a server, for every run it starts, which keeps the notifications that shutdown waits for. */
export function serverNotifier(
  engine: Engine,
  task: string | undefined,
  log: (entry: LogEntry) => void,
): ServerNotifier {
  const pending = pendingWork();
  return { ...failureNotifier(engine, task, log, pending.track), drain: pending.drain };
}
