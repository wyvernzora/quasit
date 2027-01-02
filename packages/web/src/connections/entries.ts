import type { LiveSettings } from "@quasit/api/internal";

/** A connection of the live settings. */
export type LiveConnection = LiveSettings["connections"][number];

const kinds = new Map([
  ["mcp", "MCP"],
  ["http", "HTTP"],
]);

/** A connection's kind in words: MCP or HTTP, or the driver's own name for one the page does not know. */
export const connectionKind = (driver: string) => kinds.get(driver) ?? driver;

/** The other connections that send the secret of this name. */
export const secretSharers = (
  connections: readonly LiveConnection[],
  secret: string,
  connectionId?: string,
): LiveConnection[] => connections.filter(one => one.connectionId !== connectionId && one.auth?.secret === secret);
