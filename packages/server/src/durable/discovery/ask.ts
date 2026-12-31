import { type HostTool, sourceTools, type ToolSource } from "@quasit/core";

import type { ConnectionHolder } from "../../connections/holder.js";
import type { Lease } from "../../connections/lease.js";
import type { SourcePin } from "../frames/kinds.js";

/**
 * The source of that name among those that are held. Found before the last look at a call's time, not after. A held
 * source is an object that a driver of this server made, with `name` and `list` as plain properties that do not change.
 */
export const heldSource = ({ sources }: Pick<Lease, "sources">, name: string) =>
  sources.find(held => held.name === name);

/** What a held source lists now, as a run may bind it. Rejects when any tool of it is amiss. */
export async function listTools(source: ToolSource, signal: AbortSignal): Promise<ReadonlyMap<string, HostTool>> {
  // Nothing but this call of the driver follows the last look at a call's time.
  const listed = await source.list(signal);
  return sourceTools(source.name, listed);
}

export interface Asking {
  readonly connections: Pick<ConnectionHolder, "acquire">;
  /** Aborts when nothing more is waited for. */
  readonly stop: AbortSignal;
  /** Whether nothing more is waited for, also when the process was too busy for `stop` to abort. */
  readonly isOver: () => boolean;
  /** Gets each request, which settles once its source has, however late, and its connection is released. */
  readonly late: Set<Promise<unknown>>;
}

/** The tools of the connection that the run was admitted with, or nothing when it is another, fails or is late. */
export async function askSource({ name, identity }: SourcePin, { connections, stop, isOver, late }: Asking) {
  if (identity === null || isOver()) {
    return undefined;
  }
  const lease = connections.acquire();
  const source = lease.identity(name) === identity ? heldSource(lease, name) : undefined;
  if (!source || isOver()) {
    lease.release();
    return undefined;
  }
  const listing = listTools(source, stop).finally(lease.release);
  late.add(listing);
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
