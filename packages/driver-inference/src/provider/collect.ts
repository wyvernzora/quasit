import type { AssistantMessage, AssistantMessageEvent } from "@earendil-works/pi-ai";

import { type FailureReason, projectResponse, type RecordedResponse, ResponseError } from "./response.js";

/** UTF-8 bytes of each delta, summed, and of the finished response as JSON text. */
export interface ResponseBounds {
  maxDeltaBytes: number;
  maxResponseBytes: number;
}

type TerminalEvent = Extract<AssistantMessageEvent, { type: "done" | "error" }>;

const stopReasons = {
  done: ["stop", "length", "toolUse"],
  error: ["error", "aborted"],
} as const;

const updateType = /^(?:text|thinking|toolcall)_(?:start|delta|end)$/;

interface Progress {
  started: boolean;
  deltaBytes: number;
  response?: RecordedResponse;
}

function isObject(value: unknown): value is object {
  return typeof value === "object" && value !== null;
}

function record(message: AssistantMessage, stopReason: RecordedResponse["stopReason"], maxBytes: number) {
  try {
    const text = JSON.stringify(projectResponse(message, stopReason));
    // What is returned equals what a reader of the text gets, down to a negative zero.
    return Buffer.byteLength(text) > maxBytes ? "limit" : (JSON.parse(text) as RecordedResponse);
  } catch (error) {
    return error instanceof ResponseError && error.reason === "limit" ? "limit" : "invalid";
  }
}

/** Pi reuses and mutates the message, so the copy is made before the stream goes on. */
function snapshot(event: TerminalEvent, maxBytes: number): RecordedResponse | FailureReason {
  const message = event.type === "done" ? event.message : event.error;
  if (!isObject(message)) {
    return "invalid";
  }
  if (message.stopReason === "pending" || message.stopReason === "deferred") {
    return "unsupported";
  }
  const stopReason = stopReasons[event.type].find(reason => reason === message.stopReason);
  if (!stopReason || stopReason !== event.reason) {
    return "invalid";
  }
  return record(message, stopReason, maxBytes);
}

function countDelta(progress: Progress, event: AssistantMessageEvent, maxBytes: number): FailureReason | undefined {
  if (!updateType.test(event.type)) {
    return "invalid";
  }
  if (!event.type.endsWith("_delta")) {
    return;
  }
  const delta: unknown = Reflect.get(event, "delta");
  if (typeof delta !== "string") {
    return "invalid";
  }
  progress.deltaBytes += Buffer.byteLength(delta);
  return progress.deltaBytes > maxBytes ? "limit" : undefined;
}

/** Take one event in, or say why the stream is refused. */
function accept(progress: Progress, event: AssistantMessageEvent, bounds: ResponseBounds): FailureReason | undefined {
  if (!isObject(event)) {
    return "invalid";
  }
  // A request that failed before it was sent has no start.
  const expected = event.type === "start" ? !progress.started : progress.started || event.type === "error";
  if (progress.response || !expected) {
    return "order";
  }
  if (event.type === "start") {
    progress.started = true;
    return;
  }
  if (event.type !== "done" && event.type !== "error") {
    return countDelta(progress, event, bounds.maxDeltaBytes);
  }
  const response = snapshot(event, bounds.maxResponseBytes);
  if (typeof response === "string") {
    return response;
  }
  progress.response = response;
}

/**
 * Read a model stream to its end and keep the finished response. Every failure of the stream is a ResponseError: a
 * caller that needs the source's own error or its cancellation records them before it yields.
 */
export async function collectResponse(
  events: AsyncIterable<AssistantMessageEvent>,
  bounds: ResponseBounds,
): Promise<RecordedResponse> {
  if (![bounds.maxDeltaBytes, bounds.maxResponseBytes].every(bound => Number.isSafeInteger(bound) && bound > 0)) {
    throw new RangeError("Response bounds must be positive safe integers");
  }
  const progress: Progress = { started: false, deltaBytes: 0 };
  let failure: FailureReason | undefined;
  try {
    for await (const event of events) {
      failure = accept(progress, event, bounds);
      if (failure) {
        break;
      }
    }
  } catch {
    // Closing a refused source can throw too.
    failure ??= "source";
  }
  if (failure || !progress.response) {
    throw new ResponseError(failure ?? "incomplete");
  }
  return progress.response;
}
