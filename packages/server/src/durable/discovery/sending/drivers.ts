import type { ConnectionDriver, Secrets } from "@quasit/connections";
import { httpConnectionWith } from "@quasit/driver-http";
import { mcpConnectionWith } from "@quasit/driver-mcp";

import { type ConnectionHolder, connectionHolder } from "../../../connections/holder.js";
import { installLive, type LiveInstallation } from "../../../saved/install/live.js";
import type { LiveReads } from "../../../saved/install/read.js";

import { guardOf } from "./scope.js";

/** What makes a session of the protocol, lists the tools on it and answers what the server asks meanwhile. */
const sessionMethods = new Set(["initialize", "notifications/initialized", "tools/list", "response"]);

function purposeOfMessage(method: string) {
  if (method === "tools/call") {
    return "call";
  }
  return sessionMethods.has(method) ? "setUp" : undefined;
}

export const httpGuard = guardOf(() => "call");
export const mcpGuard = guardOf(purposeOfMessage);

/** The connection drivers of the host, which send nothing that no call of a durable run asked for. */
export const guardedDrivers: Readonly<Record<string, ConnectionDriver>> = {
  http: httpConnectionWith(httpGuard.handOff, httpGuard.check, httpGuard.outcome),
  mcp: mcpConnectionWith(mcpGuard.handOff, mcpGuard.check, mcpGuard.outcome),
};

declare const isGuarded: unique symbol;

/** Connections on which no request is sent unchecked. Only `guardedHolder` and `installGuarded` make them. */
export interface Guarded {
  readonly [isGuarded]: true;
}

export const guardedHolder = (secrets: Secrets) =>
  connectionHolder(secrets, guardedDrivers) as ConnectionHolder & Guarded;

export type GuardedInstallation = LiveInstallation & Guarded;

/** As `installLive`, for durable runs. */
export const installGuarded = async (reads: LiveReads) =>
  (await installLive(reads, guardedDrivers)) as GuardedInstallation;
