import type { SandboxOptions } from "./contract.js";
import { createEncoder } from "./encode.js";
import { SandboxError } from "./error.js";
import { maxBytes, type Job } from "./messages.js";

const encode = createEncoder(maxBytes);
export const defaultTimeoutMs = 5000;

export function serialize(value: unknown): string {
  let text: string | undefined;
  try {
    text = encode(value);
  } catch {
    throw new SandboxError("invalid");
  }
  if (text === undefined || Buffer.byteLength(text) > maxBytes) throw new SandboxError("limit");
  return text;
}

function limit(n: number, maximum = 2147483647) {
  if (!Number.isSafeInteger(n) || n <= 0 || n > maximum) throw new SandboxError("invalid");
  return n;
}

/** Zero refuses every call. */
export function cap(n: number | undefined, unset: number) {
  if (n === undefined) return unset;
  if (!Number.isInteger(n) || n < 0) throw new SandboxError("invalid");
  return n;
}

function isRecord(value: unknown) {
  if (value === null || typeof value !== "object") return false;
  const prototype = Reflect.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

export function prepare({ source, input, tools = {}, limits = {} }: SandboxOptions) {
  if (typeof source !== "string") throw new SandboxError("invalid");
  if (Buffer.byteLength(source) > maxBytes) throw new SandboxError("limit");
  if (!isRecord(tools)) throw new SandboxError("invalid");
  const entries = Object.entries(tools);
  if (entries.some(([name, tool]) => !name.trim() || typeof tool !== "function")) throw new SandboxError("invalid");
  const job: Job = {
    source,
    input: serialize(input),
    names: serialize(entries.map(([name]) => name)),
    memoryBytes: limit(limits.memoryBytes ?? 16 * maxBytes, 256 * maxBytes),
    maxCalls: cap(limits.maxCalls, Infinity),
    maxToolBytes: cap(limits.maxToolBytes, 4 * maxBytes),
    now: Date.now(),
  };
  return {
    job,
    tools: entries.map(([, tool]) => tool),
    cpuMs: limit(limits.cpuMs ?? 1000),
    timeoutMs: limit(limits.timeoutMs ?? defaultTimeoutMs),
  };
}
