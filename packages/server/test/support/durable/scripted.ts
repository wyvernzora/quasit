import { onTestFinished } from "vitest";

import type { ConnectionDriver, Secrets } from "@quasit/connections";
import type { HostTool, JsonObject } from "@quasit/core";

import { guardedDrivers, guardedHolder, mcpGuard } from "../../../dist/durable/discovery/sending/drivers.js";

type List = (signal: AbortSignal) => Promise<readonly HostTool[]>;

const deployed = { tasks: new Map(), mounts: [] };

/**
 * Connections as the server holds them, over servers that answer as the test says. Each source is a connection of the
 * driver `mcp` with a credential of its own. All of it can be changed as a test goes on. Each request asks `guard` as
 * the driver does, unless a test does that itself.
 */
export function scripted(
  sources: Record<string, readonly HostTool[]>,
  { guard = mcpGuard }: { guard?: typeof mcpGuard | null } = {},
) {
  const lists = new Map<string, List>(Object.entries(sources).map(([name, tools]) => [name, answering(tools)]));
  /** What reached a server, in order: `<list or the tool's name> <host> <credential>`. */
  const requests: string[] = [];
  const leases = { acquired: 0, released: 0 };
  let credential = "sentinel-1";
  const secrets: Secrets = () => ({ value: credential });
  installDriver((name, entry, secretsNow) => {
    const { url } = entry as ReturnType<typeof entryOf>;
    const secret = secretsNow("sentinel-name");
    const at = `${new URL(url).host} ${typeof secret === "string" ? secret : secret.value}`;
    const send = async <T>(method: string, signal: AbortSignal, arrive: () => T | Promise<T>) => {
      const request = { connection: name, method };
      if (!guard) {
        return arrive();
      }
      try {
        await guard.check(request, signal);
        guard.handOff(request);
        try {
          return await arrive();
        } finally {
          // A tool that throws is a server that answers with an error.
          guard.outcome.answered(request);
        }
      } finally {
        guard.outcome.ended(request);
      }
    };
    const list: List = async signal => {
      const tools = await send("tools/list", signal, () => {
        requests.push(`list ${at}`);
        return lists.get(name)?.(signal) ?? [];
      });
      return tools.map(tool => ({
        ...tool,
        execute: (input, stop) =>
          send("tools/call", stop, () => {
            requests.push(`${tool.contract.name} ${at}`);
            return tool.execute(input, stop);
          }),
      }));
    };
    return { source: { name, list }, close: () => Promise.resolve() };
  });
  const holder = guardedHolder(secrets);
  const entries: JsonObject = Object.fromEntries(Object.keys(sources).map(name => [name, entryOf(name)]));
  const apply = (changed: JsonObject = {}) => holder.apply(Object.assign(entries, changed), deployed);
  apply();
  return {
    requests,
    leases,
    /** Answer the source's next lists with this. */
    answer: (name: string, list: List | readonly HostTool[]) =>
      lists.set(name, typeof list === "function" ? list : answering(list)),
    /** Give the source another URL. */
    move: (name: string) => apply({ [name]: { ...entryOf(name), url: `http://${name}.moved.sentinel` } }),
    /** Put another value under the name of the secret, so that every connection is built again. */
    rotate: () => {
      credential = "sentinel-2";
      apply();
    },
    /** Deploy these mounts, of which one takes its name from a connection for as long as it is deployed. */
    mount: (...mounts: string[]) => holder.apply(entries, { ...deployed, mounts }),
    connections: {
      identity: holder.identity,
      acquire() {
        leases.acquired += 1;
        const lease = holder.acquire();
        const release = () => {
          leases.released += 1;
          lease.release();
        };
        return { ...lease, release };
      },
    },
  };
}

export type Scripted = ReturnType<typeof scripted>;

const answering =
  (tools: readonly HostTool[]): List =>
  () =>
    Promise.resolve(tools);

const entryOf = (name: string) => ({
  driver: "mcp",
  url: `http://${name}.sentinel`,
  auth: { header: "X-Sentinel", secret: "sentinel-name" },
});

/** Connections of durable runs are built by this driver until the test finishes. */
function installDriver(driver: ConnectionDriver) {
  const { mcp } = guardedDrivers;
  Object.assign(guardedDrivers, { mcp: driver });
  onTestFinished(() => {
    Object.assign(guardedDrivers, { mcp });
  });
}
