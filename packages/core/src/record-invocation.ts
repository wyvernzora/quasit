import { randomUUID } from "node:crypto";

import type { BoundTool } from "./bind-tools.js";
import { capturePayload } from "./capture-payload.js";
import { codes } from "./errors.js";
import type { RuntimeEvent } from "./invocation.js";
import { addUsage } from "./invocation-usage.js";
import type { ConversationMessage } from "./conversation.js";
import type { JsonObject } from "./json.js";
import type { resolveTask } from "./resolve-task.js";
import { failureCode } from "./run-error.js";
import type { RunWriter } from "./run-writer.js";
import type { TokenUsage } from "./token-usage.js";

const retryReasons = new Set(["provider", "validation", "missing", "batch", "compaction"]);

type Work = (trace?: InvocationTrace) => Promise<JsonObject>;

export interface InvocationTrace {
  recordMessage?(message: ConversationMessage): void;
  emit(event: RuntimeEvent): void;
  child(target: BoundTool, input: JsonObject, work: Work): Promise<JsonObject>;
}

/** Each call gets a distinct closure, even for identical targets and arguments. */
export async function recordInvocation(
  writer: RunWriter,
  target: BoundTool | ReturnType<typeof resolveTask>,
  input: JsonObject,
  work: Work,
  position = 0,
  parentId?: string,
): Promise<JsonObject> {
  if (!writer.history) return work();
  const { capture } = writer.history;
  const invocationId = randomUUID();
  const identity =
    "task" in target
      ? { name: target.task.manifest.name, runtime: target.task.manifest.runtime, revision: target.task.revision }
      : { name: target.tool.contract.name, runtime: target.tool.type ?? "host" };
  const { name } = identity;
  writer.append({
    type: "started",
    at: Date.now(),
    invocationId,
    ...(parentId && { parentId }),
    position,
    ...identity,
    input: capturePayload(capture, name, "input", input),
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
    child: (child, args, run) => recordInvocation(writer, child, args, run, next++, invocationId),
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
    writer.append({
      type: "finished",
      at: Date.now(),
      invocationId,
      status: code === codes.cancelled ? "cancelled" : "failed",
      error: code,
      ...(usage && { usage }),
    });
    throw error;
  }
}
