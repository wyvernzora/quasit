/* eslint-disable max-lines -- Within the 250 lines that lint allows once the package is held to the code standard. */

import { randomUUID } from "node:crypto";

import type { BoundTool } from "../bind/tools.js";
import { codes } from "../errors.js";
import type { DriverEvent } from "../invocation/interface.js";
import type { JsonObject } from "../json.js";
import type { resolveTask } from "../task/resolve.js";
import { failureCode } from "../engine/run-error.js";
import type { TokenUsage } from "../token-usage.js";
import { reportedError } from "../tools/error.js";

import type { HistoryOptions } from "./options.js";
import type { RunWriter } from "./writer.js";
import type { ConversationMessage } from "./conversation.js";
import { addUsage } from "./usage.js";
import { capturePayload, capturesReport } from "./capture.js";
import { callIdentity } from "./call-identity.js";

const retryReasons = new Set(["provider", "validation", "missing", "batch", "compaction"]);

type Work = (trace?: InvocationTrace) => Promise<JsonObject>;

/** When a call that waited for a slot was made, and the place `position` gave it then. */
export interface QueuedPlace {
  readonly queuedAt: number;
  readonly position: number;
}

export interface InvocationTrace {
  recordMessage?(message: ConversationMessage): void;
  emit(event: DriverEvent): void;
  /**
   * `input` was charged against the byte budget when the call was made, so a call that never ran, such as one
   * cancelled while it waited for a slot, is recorded with it too. Only a child task call whose input its callee's own
   * `maxBytes` cannot hold is recorded without it, whether it runs or a test run answers it. `queued` gives a call
   * recorded later the place it had when it was made; without it the call takes the next place.
   */
  child(target: BoundTool, input: JsonObject | undefined, work: Work, queued?: QueuedPlace): ReturnType<Work>;
  position(): number;
}

export interface RecordedCall {
  readonly target: BoundTool | ReturnType<typeof resolveTask>;
  readonly input: JsonObject | undefined;
  readonly work: Work;
  readonly position?: number;
  readonly parentId?: string;
  readonly queuedAt?: number | undefined;
}

/** What the record of one started call appends with. */
interface OpenRecord {
  readonly writer: RunWriter;
  readonly target: RecordedCall["target"];
  readonly invocationId: string;
  readonly name: string;
  readonly capture: HistoryOptions["capture"];
  readonly tally: { usage?: TokenUsage };
}

/** Each call gets a distinct closure, even for identical targets and arguments. */
export async function recordInvocation(writer: RunWriter, call: RecordedCall): Promise<JsonObject> {
  const { target, input, work, position = 0, parentId, queuedAt } = call;
  if (!writer.history) {
    return work();
  }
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
  const record: OpenRecord = { writer, target, invocationId, name, capture, tally: {} };
  const trace = invocationTrace(record);
  try {
    const output = await work(trace);
    appendSucceeded(record, output);
    return output;
  } catch (error) {
    appendFailed(record, error);
    throw error;
  }
}

function invocationTrace({ writer, invocationId, tally }: OpenRecord): InvocationTrace {
  let next = 0;
  return {
    ...(writer.history?.captureConversation === true && {
      recordMessage(message: ConversationMessage) {
        writer.append({ type: "message", invocationId, at: Date.now(), message: structuredClone(message) });
      },
    }),
    child: (to, args, run, queued) =>
      recordInvocation(writer, {
        target: to,
        input: args,
        work: run,
        position: queued?.position ?? next++,
        parentId: invocationId,
        queuedAt: queued?.queuedAt,
      }),
    position: () => next++,
    emit(event) {
      if (event.type === "retry") {
        const raw = event.reason;
        const reason = retryReasons.has(raw) ? raw : "other";
        writer.append({ type: "retry", at: Date.now(), invocationId, reason });
      }
      if (event.type === "usage") {
        tally.usage = addUsage(tally.usage, event.usage);
      }
    },
  };
}

function appendSucceeded({ writer, invocationId, name, capture, tally }: OpenRecord, output: JsonObject) {
  writer.append({
    type: "finished",
    at: Date.now(),
    invocationId,
    status: "succeeded",
    output: capturePayload(capture, name, "output", output),
    ...(tally.usage && { usage: tally.usage }),
  });
}

function appendFailed({ writer, target, invocationId, name, capture, tally }: OpenRecord, error: unknown) {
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
    ...(tally.usage && { usage: tally.usage }),
  });
}
