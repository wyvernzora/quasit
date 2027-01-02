import { baseUrl } from "@quasit/connections";
import type { JsonObject } from "@quasit/core";
import { takesProvider } from "@quasit/driver-inference";

import { settingsConnections } from "../../../settings/sections/connections.js";

import type { SavedConnection, SavedKey, SavedProvider, SavedSettings, SavedAutomation } from "./form.js";

/** What a rule that every stored settings keep is broken by. It quotes nothing of what was given. */
export interface SettingsFault {
  readonly code:
    | "automation_name"
    /** The set is not there. */
    | "automation_set"
    /** Another automation of the same set has the name, letter case aside. */
    | "automation_name_taken"
    /** Its name, its driver, its address or its header is none that its driver or the server takes. */
    | "connection_refused"
    /** Another connection has the name. */
    | "connection_name_taken"
    /** Its ID is none that it can have, its address is none, or its models do not go with either. */
    | "provider_refused"
    /** There are as many without it as there may be. */
    | "too_many_providers"
    /** Two connections or providers say of one secret that it is of different accounts. */
    | "account_contradicted";
  readonly kind: "automation" | "connection" | "provider";
  readonly id: string;
}

/** A name that reads the same in a list and in a log line: no control character and no white space at either end. */
function validName(name: string) {
  if (name.trim() !== name || /\p{Cc}/u.test(name)) {
    return false;
  }
  const length = Array.from(name).length;
  return length >= 1 && length <= 100;
}

/** The member in which each driver takes the address. */
const addressMembers: Readonly<Record<string, string>> = { http: "baseUrl", mcp: "url" };

/** The entry that the driver of a connection is given, without what only the server goes by. */
export function driverEntry({ driver, address, auth }: SavedConnection): JsonObject {
  return {
    driver,
    [addressMembers[driver] ?? "address"]: address,
    ...(auth && { auth: { header: auth.header, secret: auth.secret } }),
  };
}

const isAccepted = (connection: SavedConnection) =>
  settingsConnections({ [connection.name]: driverEntry(connection) }, "").then(
    () => true,
    () => false,
  );

function automationFaults(automations: readonly SavedAutomation[], sets: ReadonlySet<string>): SettingsFault[] {
  const taken = new Set<string>();
  const faultOf = ({ name, setId }: SavedAutomation): SettingsFault["code"] | undefined => {
    // Its set is written before it with a `/`.
    if (!name.isWellFormed() || !validName(name) || name.includes("/")) {
      return "automation_name";
    }
    const isThere = setId !== null && sets.has(setId);
    const key = JSON.stringify([isThere ? setId : null, name.toLowerCase()]);
    if (taken.has(key)) {
      return "automation_name_taken";
    }
    taken.add(key);
    return setId === null || isThere ? undefined : "automation_set";
  };
  return automations.flatMap(automation => {
    const code = faultOf(automation);
    return code ? [{ code, kind: "automation", id: automation.id }] : [];
  });
}

async function connectionFaults(connections: readonly SavedConnection[]): Promise<SettingsFault[]> {
  const names = new Set<string>();
  const faults: SettingsFault[] = [];
  for (const connection of connections) {
    const { id, name } = connection;
    const fault = (code: SettingsFault["code"]) => faults.push({ code, kind: "connection", id });
    if (!(await isAccepted(connection))) {
      fault("connection_refused");
    }
    if (names.has(name)) {
      fault("connection_name_taken");
    }
    names.add(name);
  }
  return faults;
}

const maxProviders = 50;

function isAddress(address: string) {
  try {
    // The driver sends a space as it is written, which a URL drops at its end.
    return !/\s/.test(address) && Boolean(baseUrl(address, ""));
  } catch {
    return false;
  }
}

function isProvider(provider: SavedProvider) {
  const { address, models } = provider;
  const ids = new Set(models.map(({ id }) => id));
  return (
    takesProvider(provider) &&
    (address === null ? models.length === 0 : isAddress(address)) &&
    ids.size === models.length &&
    models.every(({ contextTokens, outputTokens }) => outputTokens <= contextTokens)
  );
}

const providerFaults = (providers: readonly SavedProvider[]): SettingsFault[] => [
  ...providers
    .filter(one => !isProvider(one))
    .map(({ id }) => ({ code: "provider_refused", kind: "provider", id }) as const),
  ...providers.slice(maxProviders).map(({ id }) => ({ code: "too_many_providers", kind: "provider", id }) as const),
];

/** Whoever says of a secret that it is of another account than the one before says. */
function contradictions({ connections, providers }: SavedSettings): SettingsFault[] {
  const accounts = new Map<string, string | null>();
  const faultsIn = (kind: SettingsFault["kind"], users: readonly { id: string; auth: SavedKey | null }[]) =>
    users.flatMap(({ id, auth }): SettingsFault[] => {
      if (!auth) {
        return [];
      }
      const isContradicted = accounts.has(auth.secret) && accounts.get(auth.secret) !== auth.account;
      accounts.set(auth.secret, auth.account);
      return isContradicted ? [{ code: "account_contradicted", kind, id }] : [];
    });
  return [...faultsIn("connection", connections), ...faultsIn("provider", providers)];
}

/**
 * What is wrong with settings whatever the tasks are, where there are sets of these IDs. It asks no server and reads no
 * secret.
 */
export const settingsFaults = async (
  settings: SavedSettings,
  sets: ReadonlySet<string>,
): Promise<readonly SettingsFault[]> => [
  ...automationFaults(settings.automations, sets),
  ...(await connectionFaults(settings.connections)),
  ...providerFaults(settings.providers),
  ...contradictions(settings),
];
