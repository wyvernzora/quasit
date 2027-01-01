import type { HostTool, ToolSource } from "@quasit/core";

import type { GuardedInstallation } from "../../../src/durable/discovery/sending/drivers.js";
import { gateIds } from "../../../src/saved/activate/decide/gates.js";
import { usedIdentity } from "../../../src/saved/admit/access.js";
import { mcpConnection } from "../saved/operating.js";

/** A connection with the one tool `find`, which a test can change, or with what `given` lists. */
export function heldSource(id: string, given?: readonly ToolSource[]) {
  const connection = mcpConnection(id);
  const source = {
    ...{ readOnly: false, description: "", asked: [] as AbortSignal[] },
    /** Whether it can be held, has nothing to wait for and was not replaced since. */
    ...{ isInstalled: true, isAbsent: false, isSame: true },
    before: () => Promise.resolve<unknown>(0),
  };
  const schema = { type: "object" };
  const list = async (signal: AbortSignal): Promise<readonly HostTool[]> => {
    source.asked.push(signal);
    await source.before();
    const { description, readOnly } = source;
    const contract = { name: `${id}/find`, description, input: schema, output: schema };
    return [{ contract, ...(readOnly && { readOnly }), execute: () => Promise.reject(new Error("Only listed")) }];
  };
  const hold = () => {
    let isHeld = true;
    const release = () => {
      isHeld = false;
    };
    const identity = () => usedIdentity(connection);
    return { sources: given ?? [{ name: id, list }], identity, isReady: () => isHeld && source.isSame, release };
  };
  const prepare = ([gate]: readonly string[]) =>
    gate === gateIds.connection(connection.id) && source.isInstalled ? hold() : undefined;
  const live = { prepare, gates: { isAbsent: () => source.isAbsent } };
  return { connection, source, live: live as unknown as Pick<GuardedInstallation, "prepare" | "gates"> };
}
