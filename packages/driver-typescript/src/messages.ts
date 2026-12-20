import type { JSValueHandle } from "quickjs-wasi";

export interface Job {
  source: string;
  input: string;
  names: string;
  memoryBytes: number;
}

export interface Request {
  id: number;
  slot: number;
  input: string;
}
export interface Reply {
  id: number;
  output?: string;
}
interface MessageFailure {
  failure: "bridge" | "limit";
}
export type Report = "ready" | Request | { result: string } | { failure: "execution" } | MessageFailure;

export const maxCalls = 128;
export const maxBytes = 1024 * 1024;

export const maxToolBytes = 4 * maxBytes;

// Check code units before copying out of the limited guest heap, then UTF-8 bytes.
export function readMessage(value: JSValueHandle): { text: string; bytes: number } | MessageFailure {
  if (value.isUndefined) return { failure: "limit" };
  if (!value.isString) return { failure: "bridge" };
  if (value.length > maxBytes) return { failure: "limit" };
  const text = value.toString();
  const bytes = Buffer.byteLength(text);
  return bytes > maxBytes ? { failure: "limit" } : { text, bytes };
}
