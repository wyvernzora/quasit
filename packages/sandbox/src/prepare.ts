import type { SandboxOptions } from "./contract.js";
import { createEncoder } from "./encode.js";
import { SandboxError } from "./error.js";
import { maxBytes, type Job } from "./messages.js";

const encode = createEncoder();
export const defaultTimeoutMs = 5000;

export function serialize(value: unknown): string {
  try {
    const text = encode(value);
    if (Buffer.byteLength(text) <= maxBytes) return text;
  } catch {
    // Do not forward host exceptions.
  }
  throw new SandboxError("invalid");
}

function limit(n: number, maximum = 2147483647) {
  if (!Number.isSafeInteger(n) || n <= 0 || n > maximum) throw new SandboxError("invalid");
  return n;
}

function isRecord(value: unknown) {
  if (value === null || typeof value !== "object") return false;
  const prototype = Reflect.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
}

export function prepare({ source, input, tools = {}, limits = {} }: SandboxOptions) {
  if (typeof source !== "string" || Buffer.byteLength(source) > maxBytes) throw new SandboxError("invalid");
  if (!isRecord(tools)) throw new SandboxError("invalid");
  const entries = Object.entries(tools);
  if (entries.some(([name, tool]) => !name.trim() || typeof tool !== "function")) throw new SandboxError("invalid");
  const job: Job = {
    source,
    input: serialize(input),
    names: serialize(entries.map(([name]) => name)),
    memoryBytes: limit(limits.memoryBytes ?? 16 * maxBytes, 256 * maxBytes),
  };
  return {
    job,
    tools: entries.map(([, tool]) => tool),
    cpuMs: limit(limits.cpuMs ?? 1000),
    timeoutMs: limit(limits.timeoutMs ?? defaultTimeoutMs),
  };
}
