import type { LiveSettings, ToolList } from "@quasit/api/internal";

import type { LiveConnection } from "./entries.js";
import type { ToolsRead } from "./tools.js";

/** What of the live settings tells whether a connection can be used. */
type Installed = Pick<LiveSettings, "heads" | "secrets" | "installation">;

const reasons = new Map([
  ["unknown_account", "Account is not known"],
  ["secret_missing", "Secret is not set"],
  ["secret_unreadable", "Secret cannot be read"],
  ["secrets_off", "Secret store is off"],
  ["connection_refused", "Refused by its driver"],
  ["unreachable", "Not reachable"],
  ["refused", "Refused by the service"],
  ["timeout", "No answer in time"],
  ["no_answer", "Not an MCP server"],
  ["unanswered", "Not listing its tools"],
  ["unlisted", "Tools not listed"],
  ["unread", "Settings not read"],
]);

/**
 * Whether a connection works: broken for what keeps the server from using it or from listing its tools, with the code
 * of that; not ready while the server could not read its own settings, which says nothing of the connection; checking
 * until its tools are told as it is now; working once they are listed; unknown when that could not be read.
 */
export type ConnectionState =
  | { readonly state: "working" | "checking" | "unknown" }
  | { readonly state: "broken" | "unready"; readonly reason: string; readonly code: string };

const hindered = (state: "broken" | "unready", code: string): ConnectionState => ({
  ...{ state, reason: reasons.get(code) ?? code, code },
});

/** What keeps the server from using a connection at all, by what it told. */
function obstacleOf({ connectionId, auth }: LiveConnection, { secrets, installation }: Installed) {
  if (auth?.account === null) {
    return "unknown_account";
  }
  const unbuilt = installation.unbuilt.find(one => one.connectionId === connectionId);
  return auth && !secrets.includes(auth.secret) ? "secret_missing" : unbuilt?.code;
}

export const toldOf = (told: ToolsRead, connectionId: string): ToolList["connections"][number] | undefined =>
  told.value?.connections.find(one => one.connectionId === connectionId);

/** The server's word for why the tools are not listed, or without one that tells why, whether they were before. */
function unlistedCode({ state, reason = "unavailable" }: ToolList["connections"][number]) {
  if (reason !== "unavailable") {
    return reason;
  }
  return state === "seen" ? "unanswered" : "unlisted";
}

export function connectionState(connection: LiveConnection, installed: Installed, told: ToolsRead): ConnectionState {
  const obstacle = obstacleOf(connection, installed);
  if (obstacle !== undefined) {
    return hindered("broken", obstacle);
  }
  const isOfNow = told.liveId === installed.heads.liveId;
  const found = isOfNow ? toldOf(told, connection.connectionId) : undefined;
  if (found?.state === "listed") {
    return { state: "working" };
  }
  if (told.isAsking || !isOfNow) {
    return { state: "checking" };
  }
  if (!found) {
    return { state: "unknown" };
  }
  if (installed.installation.isUnread) {
    return hindered("unready", "unread");
  }
  return hindered("broken", unlistedCode(found));
}

/** The Tools cell: how many tools the connection lists, "…" while checking, a dash when broken or unknown. */
export function toolsText({ state }: ConnectionState, told: ToolsRead, connectionId: string) {
  if (state === "checking") {
    return "…";
  }
  return state === "working" ? String(toldOf(told, connectionId)?.tools.length) : "—";
}
