import type { Connections } from "@quasit/connections";
import type { ToolSource } from "@quasit/core";

/** The connections that one run, check or listing started with, which stay open until it releases them. */
export interface Lease {
  /** The working connections' sources, and for each broken one a source that cannot list its tools. */
  readonly sources: readonly ToolSource[];
  /** The names of the broken connections. */
  readonly broken: ReadonlySet<string>;
  /** Release the connections. Only the first call counts. */
  readonly release: () => void;
}

/** One built connection, with what decides when it may close. */
export interface Built {
  readonly connections: Connections;
  /** The leases that hold it. */
  users: number;
  /** Whether the stored document still holds its entry unchanged. */
  kept: boolean;
  closed?: Promise<void>;
}

/** Close `built` once the document no longer holds it and no lease does. A failure to close has no one to tell. */
export function settle(built: Built) {
  if (!built.kept && built.users === 0) {
    built.closed ??= built.connections.close().catch(() => undefined);
  }
}

/** A lease on `using`, which holds each of them until it is released. */
export function lease(using: readonly Built[], sources: readonly ToolSource[], broken: ReadonlySet<string>): Lease {
  for (const built of using) {
    built.users++;
  }
  let held = true;
  const release = () => {
    if (!held) {
      return;
    }
    held = false;
    for (const built of using) {
      built.users--;
      settle(built);
    }
  };
  return { sources, broken, release };
}
