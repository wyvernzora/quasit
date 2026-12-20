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
export type Report = "ready" | Request | { result: string } | { failure: "execution" | "bridge" };

export const maxCalls = 128;
export const maxBytes = 1024 * 1024;

export const maxToolBytes = 4 * maxBytes;

// Check code units before copying out of the limited guest heap, then UTF-8 bytes.
export function readMessage(value: JSValueHandle) {
  if (!value.isString || value.length > maxBytes) return;
  const text = value.toString();
  if (Buffer.byteLength(text) <= maxBytes) return text;
}
