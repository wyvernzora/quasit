import { createHash } from "node:crypto";

import { encodeFields } from "../../saved/save/fields.js";
import type { StoredFailure } from "../../store/notices/decided.js";
import type { FailureKey } from "../../store/notices/events.js";

/**
 * The whole input of one run of the failure task. It holds no message, payload, item, cursor or setting. A notice about
 * a run or a trigger of an automation names the automation by its ID as `automation` and by its `name`.
 */
export type Notice =
  | { event: "run failed"; task: string; runId: string; code: string; automation?: string; name?: string }
  | { event: "run refused"; task: string; automation: string; name: string; runId?: string; code: string }
  | { event: "source failing"; task: string; automation: string; name: string; source: string; code: string }
  | { event: "run interrupted"; task: string; runId: string; automation?: string; name?: string }
  | { event: "automation broken"; automation: string; name: string; code: string }
  | { event: "connection broken"; name: string; code: string };

type RunFailure = Extract<StoredFailure, { kind: "run" }>;

function runNotice({ subject: runId, reason, task, automationId, name }: RunFailure): Notice {
  const named = automationId !== null && name !== null && { automation: automationId, name };
  return reason === "interrupted"
    ? { event: "run interrupted", task, runId, ...named }
    : { event: "run failed", task, runId, code: reason, ...named };
}

/** What the failure task is told. Every name is the one that was stored with the failure. */
export function noticeOf(failure: StoredFailure): Notice {
  if (failure.kind === "run") {
    return runNotice(failure);
  }
  const { subject: automation, reason: code, name } = failure;
  switch (failure.kind) {
    case "source_failure":
      return { event: "source failing", task: failure.task, automation, name, source: failure.source, code };
    case "target_refusal":
      return { event: "run refused", task: failure.task, automation, name, code };
    case "workflow":
      return { event: "automation broken", automation, name, code };
    case "connection":
      return { event: "connection broken", name, code };
  }
}

/** The ID of the one run that can tell of the failure, whatever is live when it is started. */
export const notificationIdOf = ({ kind, subject, episode }: FailureKey) =>
  createHash("sha256")
    .update(encodeFields(["quasit notice run 1", kind, subject, episode]))
    .digest("hex");
