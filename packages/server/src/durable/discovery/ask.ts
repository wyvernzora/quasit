import { type HostTool, sourceTools } from "@quasit/core";

import type { ConnectionHolder } from "../../connections/holder.js";
import type { Lease } from "../../connections/lease.js";
import type { SourcePin } from "../frames/kinds.js";

/** What the source of a held connection lists now, as a run may bind it. Rejects when any tool of it is amiss. */
export async function listTools(
  { sources }: Lease,
  name: string,
  signal: AbortSignal,
): Promise<ReadonlyMap<string, HostTool>> {
  const source = sources.find(held => held.name === name);
  if (!source) {
    throw new Error("The connection has no source");
  }
  return sourceTools(name, await source.list(signal));
}

export interface Asking {
  readonly connections: Pick<ConnectionHolder, "acquire">;
  /** Aborts when nothing more is waited for. */
  readonly stop: AbortSignal;
  /** Whether nothing more is waited for, also when the process was too busy for `stop` to abort. */
  readonly isOver: () => boolean;
  /** Gets each request, which settles once its source has, however late, and its connection is released. */
  readonly asked: Set<Promise<unknown>>;
}

/** The tools of the connection that the run was admitted with, or nothing when it is another, fails or is late. */
export async function askSource({ name, identity }: SourcePin, { connections, stop, isOver, asked }: Asking) {
  if (identity === null || isOver()) {
    return undefined;
  }
  const lease = connections.acquire();
  if (lease.identity(name) !== identity || isOver()) {
    lease.release();
    return undefined;
  }
  const listing = listTools(lease, name, stop).finally(lease.release);
  asked.add(listing);
  try {
    const tools = await Promise.race([listing, whenAborted(stop)]);
    return lease.isCurrent(name) && !isOver() ? tools : undefined;
  } catch {
    // The error of a source can carry a URL or a credential.
    return undefined;
  }
}

const whenAborted = (signal: AbortSignal) =>
  new Promise<never>((_, reject) => {
    const stop = () => {
      reject(new Error("Stopped"));
    };
    signal.addEventListener("abort", stop, { once: true });
  });
