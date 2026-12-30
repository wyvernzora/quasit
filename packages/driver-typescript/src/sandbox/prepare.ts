import type { SandboxOptions } from "./options.js";
import { createEncoder } from "./encode.js";
import { SandboxError } from "./error.js";
import { maxBytes, type Job } from "./messages.js";

const encode = createEncoder(maxBytes);
export const defaultTimeoutMs = 5000;
/** The guest's clock import holds nanoseconds in 64 unsigned bits, which wrap past this many milliseconds. */
const latestInstant = 18_446_744_073_709;

export function serialize(value: unknown): string {
  let text: string | undefined;
  try {
    text = encode(value);
  } catch {
    throw new SandboxError("invalid");
  }
  if (text === undefined || Buffer.byteLength(text) > maxBytes) {
    throw new SandboxError("limit");
  }
  return text;
}

function positiveLimit(n: number, maximum = 2147483647) {
  if (!Number.isSafeInteger(n) || n <= 0 || n > maximum) {
    throw new SandboxError("invalid");
  }
  return n;
}

/** Zero refuses every call. */
export function nonnegativeCap(n: number | undefined, unset: number) {
  if (n === undefined) {
    return unset;
  }
  if (!Number.isInteger(n) || n < 0) {
    throw new SandboxError("invalid");
  }
  return n;
}

function guestInstant(milliseconds: number) {
  if (!Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > latestInstant) {
    throw new SandboxError("invalid");
  }
  return milliseconds;
}

function isRecord(value: unknown) {
  if (value === null || typeof value !== "object") {
    return false;
  }
  const prototype = Reflect.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

function checkSource(source: string) {
  if (typeof source !== "string") {
    throw new SandboxError("invalid");
  }
  if (Buffer.byteLength(source) > maxBytes) {
    throw new SandboxError("limit");
  }
}

function toolEntries(tools: NonNullable<SandboxOptions["tools"]>) {
  if (!isRecord(tools)) {
    throw new SandboxError("invalid");
  }
  const entries = Object.entries(tools);
  if (entries.some(([name, tool]) => !name.trim() || typeof tool !== "function")) {
    throw new SandboxError("invalid");
  }
  return entries;
}

export function prepare({ source, input, tools = {}, limits = {}, startedAt = Date.now() }: SandboxOptions) {
  checkSource(source);
  const entries = toolEntries(tools);
  const job: Job = {
    source,
    input: serialize(input),
    names: serialize(entries.map(([name]) => name)),
    memoryBytes: positiveLimit(limits.memoryBytes ?? 16 * maxBytes, 256 * maxBytes),
    maxCalls: nonnegativeCap(limits.maxCalls, Infinity),
    maxToolBytes: nonnegativeCap(limits.maxToolBytes, 4 * maxBytes),
    startedAt: guestInstant(startedAt),
  };
  return {
    job,
    tools: entries.map(([, tool]) => tool),
    cpuMs: positiveLimit(limits.cpuMs ?? 1000),
    timeoutMs: positiveLimit(limits.timeoutMs ?? defaultTimeoutMs),
  };
}
