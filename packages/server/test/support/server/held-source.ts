import type { HostTool } from "@quasit/core";

import type { GuardedInstallation } from "../../../src/durable/discovery/sending/drivers.js";
import { gateIds } from "../../../src/saved/activate/decide/gates.js";
import { usedIdentity } from "../../../src/saved/admit/access.js";
import { mcpConnection } from "../saved/operating.js";

/** A connection that is installed, with the one tool `find`, which a test can change or have listed when it likes. */
export function heldSource(id: string) {
  const connection = mcpConnection(id);
  const source = {
    readOnly: false,
    description: "",
    /** The signal of each listing that was begun. */
    asked: [] as AbortSignal[],
    before: () => Promise.resolve<unknown>(undefined),
  };
  const list = async (signal: AbortSignal): Promise<readonly HostTool[]> => {
    source.asked.push(signal);
    await source.before();
    const { description, readOnly } = source;
    const contract = { name: `${id}/find`, description, input: { type: "object" }, output: { type: "object" } };
    return [{ contract, ...(readOnly && { readOnly }), execute: () => Promise.reject(new Error("Only listed")) }];
  };
  const held = {
    sources: [{ name: id, list }],
    ...{ identity: () => usedIdentity(connection), isReady: () => true, release: () => undefined },
  };
  const prepare = ([gate]: readonly string[]) => (gate === gateIds.connection(connection.id) ? held : undefined);
  return { connection, source, live: { prepare } as unknown as Pick<GuardedInstallation, "prepare"> };
}
