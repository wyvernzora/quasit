import type { JSValueHandle } from "quickjs-wasi";

export interface Job {
  source: string;
  input: string;
  names: string;
  memoryBytes: number;
  maxCalls: number;
  maxToolBytes: number;
  /** Milliseconds since the epoch that the guest's clock answers: the caller's instant, else when the host started. */
  startedAt: number;
}

export interface Request {
  id: number;
  slot: number;
  input: string;
}
/** A failed call carries only its code. */
export interface Reply {
  id: number;
  output?: string;
  code?: string;
}
interface MessageFailure {
  failure: "bridge" | "limit";
}
/** `failed` names the call whose failure ended the task. `drained` comes after the calls the guest has made. */
export type Report =
  "ready" | "drained" | Request | { result: string } | { failed: number } | { failure: "execution" } | MessageFailure;

/** Of a compiled module that is run, and of each message. */
export const maxBytes = 1024 * 1024;

// Check code units before copying out of the limited guest heap, then UTF-8 bytes.
export function readMessage(value: JSValueHandle): { text: string; bytes: number } | MessageFailure {
  if (value.isUndefined) {
    return { failure: "limit" };
  }
  if (!value.isString) {
    return { failure: "bridge" };
  }
  if (value.length > maxBytes) {
    return { failure: "limit" };
  }
  const text = value.toString();
  const bytes = Buffer.byteLength(text);
  return bytes > maxBytes ? { failure: "limit" } : { text, bytes };
}
