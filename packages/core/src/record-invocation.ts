import { randomUUID } from "node:crypto";

import type { BoundTool } from "./bind-tools.js";
import { capturePayload, capturesReport } from "./capture-payload.js";
import { codes } from "./errors.js";
import type { DriverEvent } from "./invocation.js";
import { addUsage } from "./invocation-usage.js";
import type { ConversationMessage } from "./conversation.js";
import type { JsonObject } from "./json.js";
import type { resolveTask } from "./resolve-task.js";
import { failureCode } from "./run-error.js";
import type { RunWriter } from "./run-writer.js";
import type { TokenUsage } from "./token-usage.js";
import { reportedError } from "./tool-error.js";

const retryReasons = new Set(["provider", "validation", "missing", "batch", "compaction"]);

type Work = (trace?: InvocationTrace) => Promise<JsonObject>;

export interface InvocationTrace {
  recordMessage?(message: ConversationMessage): void;
  emit(event: DriverEvent): void;
  /** A call that never ran has no input: it was never charged against the byte budget. */
  child(target: BoundTool, input: JsonObject | undefined, work: Work, queuedAt?: number): Promise<JsonObject>;
}

/** Each call gets a distinct closure, even for identical targets and arguments. */
export async function recordInvocation(
  writer: RunWriter,
  target: BoundTool | ReturnType<typeof resolveTask>,
  input: JsonObject | undefined,
  work: Work,
  position = 0,
  parentId?: string,
  queuedAt?: number,
): Promise<JsonObject> {
  if (!writer.history) return work();
  const { capture } = writer.history;
  const invocationId = randomUUID();
  const identity =
    "task" in target
      ? { name: target.task.manifest.name, driver: target.task.manifest.driver, revision: target.task.revision }
      : { name: target.tool.contract.name, driver: target.tool.driver ?? "host" };
  const { name } = identity;
  writer.append({
    type: "started",
    at: Date.now(),
    ...(queuedAt !== undefined && { queuedAt }),
    invocationId,
    ...(parentId && { parentId }),
    position,
    ...identity,
    ...(input && { input: capturePayload(capture, name, "input", input) }),
  });
  await writer.ready();

  let next = 0;
  let usage: TokenUsage | undefined;
  const trace: InvocationTrace = {
    ...(writer.history.captureConversation === true && {
      recordMessage(message: ConversationMessage) {
        writer.append({ type: "message", invocationId, at: Date.now(), message: structuredClone(message) });
      },
    }),
    child: (child, args, run, queuedAt) => recordInvocation(writer, child, args, run, next++, invocationId, queuedAt),
    emit(event) {
      if (event.type === "retry") {
        const raw = event.reason;
        const reason = retryReasons.has(raw) ? raw : "other";
        writer.append({ type: "retry", at: Date.now(), invocationId, reason });
      }
      if (event.type === "usage") usage = addUsage(usage, event.usage);
    },
  };
  try {
    const output = await work(trace);
    writer.append({
      type: "finished",
      at: Date.now(),
      invocationId,
      status: "succeeded",
      output: capturePayload(capture, name, "output", output),
      ...(usage && { usage }),
    });
    return output;
  } catch (error) {
    const code = failureCode(error);
    // A task's failure never carries text, even when it rethrows its tool's failure.
    const text = "task" in target ? undefined : reportedError(error);
    writer.append({
      type: "finished",
      at: Date.now(),
      invocationId,
      status: code === codes.cancelled ? "cancelled" : "failed",
      error: code,
      ...(text !== undefined && capturesReport(capture, name) && { errorText: text }),
      ...(usage && { usage }),
    });
    throw error;
  }
}
