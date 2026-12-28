import { randomUUID } from "node:crypto";

import type { BoundTool } from "../bind/tools.js";
import { codes } from "../errors.js";
import type { DriverEvent } from "../invocation/interface.js";
import type { JsonObject } from "../json.js";
import type { resolveTask } from "../task/resolve.js";
import { failureCode } from "../engine/run-error.js";
import type { TokenUsage } from "../token-usage.js";
import { reportedError } from "../tools/error.js";

import type { RunWriter } from "./writer.js";
import type { ConversationMessage } from "./conversation.js";
import { addUsage } from "./usage.js";
import { capturePayload, capturesReport } from "./capture.js";
import { callIdentity } from "./call-identity.js";

const retryReasons = new Set(["provider", "validation", "missing", "batch", "compaction"]);

type Work = (trace?: InvocationTrace) => Promise<JsonObject>;

export interface InvocationTrace {
  recordMessage?(message: ConversationMessage): void;
  emit(event: DriverEvent): void;
  /**
   * `input` was charged against the byte budget when the call was made, so a call that never ran, such as one
   * cancelled while it waited for a slot, is recorded with it too. Only a child task call whose input its callee's own
   * `maxBytes` cannot hold is recorded without it, whether it runs or a test run answers it. `at` is the place
   * `position` gave the call when it was made, for a call recorded later; without it the call takes the next place.
   */
  child(target: BoundTool, input: JsonObject | undefined, work: Work, queuedAt?: number, at?: number): ReturnType<Work>;
  position(): number;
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
  const identity = callIdentity(target);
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
    child: (to, args, run, queued, at = next++) => recordInvocation(writer, to, args, run, at, invocationId, queued),
    position: () => next++,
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
