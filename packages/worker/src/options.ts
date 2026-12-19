import { isLoopback, limitsSchema, type Limits } from "@quasit/protocol";
import type { Runtime } from "@quasit/runtime";

/** Configuration for one standalone worker. Capacity is shared by all authenticated connections. */
export interface WorkerOptions {
  runtime: Runtime;
  /** Shared bearer secret. Non-loopback listeners require at least 32 characters. */
  token: string;
  id?: string;
  host?: string;
  /** Use zero or omit the port to let the operating system choose an available port. */
  port?: number;
  /** Separate HTTP scrape listener. Disabled by default. Port zero selects an available port. */
  metrics?: { port: number; host?: string };
  /** PEM certificate chain and private key. Required outside loopback. */
  tls?: { cert: Buffer; key: Buffer };
  /** Maximum number of opening, active and idle sessions combined. Defaults to eight. */
  maxSessions?: number;
  /** Milliseconds to wait for the first or next prompt. Active prompts have their own deadline. */
  idleMs?: number;
  /** Per-prompt ceilings advertised to clients. Unspecified fields use the worker defaults. */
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
  metrics,
}: WorkerOptions) {
  if (!tls && !isLoopback(host)) throw new Error("TLS is required outside loopback");
  if (!token || token.length > 4096 || !id || id.length > 256) throw new Error("Invalid worker ID or token");
  if (!isLoopback(host) && token.trim().length < 32)
    throw new Error("Remote workers require a random token of at least 32 characters");
  if (![idleMs, maxSessions].every(n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647))
    throw new Error("Invalid worker capacity or idle timeout");
  if (metrics && (!Number.isInteger(metrics.port) || metrics.port < 0 || metrics.port > 65535 || metrics.host === ""))
    throw new Error("Invalid metrics address");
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
  return { worker, runtime, token, host, port, tls, metrics };
}

export type Worker = ReturnType<typeof configure>["worker"];
