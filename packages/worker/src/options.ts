import { isLoopback, limitsSchema, type Limits } from "@quasit/protocol";
import type { Runtime } from "@quasit/runtime";

export interface WorkerOptions {
  runtime: Runtime;
  token: string;
  id?: string;
  host?: string;
  port?: number;
  tls?: { cert: Buffer; key: Buffer };
  maxSessions?: number;
  idleMs?: number;
  limits?: Partial<Limits>;
}

export function configure({
  runtime,
  token,
  id = "general",
  host = "127.0.0.1",
  port = 0,
  tls,
  maxSessions = 8,
  idleMs = 300000,
  limits,
}: WorkerOptions) {
  if (!tls && !isLoopback(host)) throw new Error("TLS is required outside loopback");
  if (!token || token.length > 4096 || !id || id.length > 256) throw new Error("Invalid worker ID or token");
  if (!isLoopback(host) && token.trim().length < 32)
    throw new Error("Remote workers require a random token of at least 32 characters");
  if (![idleMs, maxSessions].every(n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647))
    throw new Error("Invalid worker capacity or idle timeout");
  const worker = {
    id,
    maxSessions,
    idleMs,
    limits: limitsSchema.parse({
      timeoutMs: 1800000,
      maxToolCalls: 128,
      maxTurns: 64,
      maxCorrections: 2,
      maxOutputBytes: 262144,
      ...limits,
    }),
  };
  return { worker, runtime, token, host, port, tls };
}

export type Worker = ReturnType<typeof configure>["worker"];
