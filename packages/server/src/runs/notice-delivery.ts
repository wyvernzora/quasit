import { type Engine, RunError, type RunHandle } from "@quasit/core";

import { code } from "../triggers/poll.js";
import type { LogEntry } from "../triggers/run.js";

import type { Notice } from "./failure-notifier.js";

/** The run, the workflow by its ID and name, or both, that a notice is about. */
function subject(notice: Notice) {
  return {
    event: notice.event,
    ...("runId" in notice && { runId: notice.runId }),
    ...("workflow" in notice && { workflow: notice.workflow }),
    ...("name" in notice && { name: notice.name }),
  };
}

export interface Delivery {
  readonly engine: Engine;
  readonly log: (entry: LogEntry) => void;
  readonly track: (work: Promise<void>) => void;
}

/** Run the failure task with `notice`, logging whether the notification was sent. */
export async function deliverNotice(delivery: Delivery, failureTask: string, notice: Notice) {
  const { engine, log, track } = delivery;
  const about = subject(notice);
  let handle: RunHandle;
  try {
    // The run the notice names, as the server built it, so the run's summary can name it without its input.
    const failedRun = about.runId !== undefined && { failedRun: about.runId };
    handle = await engine.start(failureTask, notice, { origin: "failure", ...failedRun });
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
