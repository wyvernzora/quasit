import { createHash } from "node:crypto";

import { encodeFields } from "../../saved/save/fields.js";
import type { StoredFailure } from "../../store/notices/decided.js";
import type { FailureKey } from "../../store/notices/events.js";
import type { Notice } from "../failure-notifier.js";

type RunFailure = Extract<StoredFailure, { kind: "run" }>;

function runNotice({ subject: runId, reason, task, workflowId, name }: RunFailure): Notice {
  const named = workflowId !== null && name !== null && { workflow: workflowId, name };
  return reason === "interrupted"
    ? { event: "run interrupted", task, runId, ...named }
    : { event: "run failed", task, runId, code: reason, ...named };
}

/** What the failure task is told. Every name is the one that was stored with the failure. */
export function noticeOf(failure: StoredFailure): Notice {
  if (failure.kind === "run") {
    return runNotice(failure);
  }
  const { subject: workflow, reason: code, name } = failure;
  switch (failure.kind) {
    case "source_failure":
      return { event: "source failing", task: failure.task, workflow, name, source: failure.source, code };
    case "target_refusal":
      return { event: "run refused", task: failure.task, workflow, name, code };
    case "workflow":
      return { event: "workflow broken", workflow, name, code };
    case "connection":
      return { event: "connection broken", name, code };
  }
}

/** The ID of the one run that can tell of the failure, whatever is live when it is started. */
export const notificationIdOf = ({ kind, subject, episode }: FailureKey) =>
  createHash("sha256")
    .update(encodeFields(["quasit notice run 1", kind, subject, episode]))
    .digest("hex");
