import type { Call, RunEvent } from "./call-tree.js";

export type Started = Extract<RunEvent, { type: "started" }>;
export type Finished = Extract<RunEvent, { type: "finished" }>;
export type OfCall = Extract<RunEvent, { type: "message" | "retry" | "finished" }>;

export function startedCall(event: Started, status: Call["status"]): Call {
  const { invocationId: id, name, driver, revision, mode, unlisted, readOnly, input, queuedAt, at } = event;
  const call: Call = {
    id,
    name,
    driver,
    task: revision !== undefined,
    status,
    startedAt: at,
    messages: [],
    retries: [],
    children: [],
  };
  Object.assign(call, { ...(mode && { mode }), ...(unlisted && { unlisted }), ...(input && { input }) });
  if (readOnly) {
    call.readOnly = readOnly;
  }
  if (queuedAt !== undefined) {
    call.queuedAt = queuedAt;
  }
  return call;
}

export function finish(call: Call, event: Finished, finishOrder: number) {
  const { output, error, errorText, usage } = event;
  Object.assign(call, { status: event.status, durationMs: event.at - call.startedAt, finishOrder });
  Object.assign(call, { ...(output && { output }), ...(error !== undefined && { error }) });
  Object.assign(call, { ...(errorText !== undefined && { errorText }), ...(usage && { usage }) });
}
