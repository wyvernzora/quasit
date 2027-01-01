import type { JsonObject } from "@quasit/core";

import { settingsConnections } from "../../../settings/sections/connections.js";
import { validFolder, validName } from "../../../settings/sections/workflows.js";

import type { SavedConnection, SavedSettings, SavedWorkflow } from "./form.js";

/** What a rule that every stored settings keep is broken by. It quotes nothing of what was given. */
export interface SettingsFault {
  readonly code:
    | "workflow_name"
    | "workflow_folder"
    /** Another workflow has the name. */
    | "workflow_name_taken"
    /** Its name, its driver, its address or its header is none that its driver or the server takes. */
    | "connection_refused"
    /** Another connection has the name. */
    | "connection_name_taken"
    /** Two connections say of one secret that it is of different accounts. */
    | "account_contradicted";
  readonly kind: "workflow" | "connection";
  readonly id: string;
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

function workflowFault({ name, folder }: SavedWorkflow, names: ReadonlySet<string>): SettingsFault["code"] | undefined {
  if (!name.isWellFormed() || !validName(name)) {
    return "workflow_name";
  }
  if (folder !== null && !(folder.isWellFormed() && validFolder(folder))) {
    return "workflow_folder";
  }
  return names.has(name) ? "workflow_name_taken" : undefined;
}

function workflowFaults(workflows: readonly SavedWorkflow[]): SettingsFault[] {
  const names = new Set<string>();
  return workflows.flatMap(workflow => {
    const code = workflowFault(workflow, names);
    names.add(workflow.name);
    return code ? [{ code, kind: "workflow", id: workflow.id }] : [];
  });
}

async function connectionFaults(connections: readonly SavedConnection[]): Promise<SettingsFault[]> {
  const names = new Set<string>();
  const accounts = new Map<string, string | null>();
  const faults: SettingsFault[] = [];
  for (const connection of connections) {
    const { id, name, auth } = connection;
    const fault = (code: SettingsFault["code"]) => faults.push({ code, kind: "connection", id });
    if (!(await isAccepted(connection))) {
      fault("connection_refused");
    }
    if (names.has(name)) {
      fault("connection_name_taken");
    }
    names.add(name);
    if (auth && accounts.has(auth.secret) && accounts.get(auth.secret) !== auth.account) {
      fault("account_contradicted");
    }
    if (auth) {
      accounts.set(auth.secret, auth.account);
    }
  }
  return faults;
}

/**
 * What is wrong with settings whatever the tasks are. Nothing with a fault is ever stored. It asks no server and reads
 * no secret.
 */
export const settingsFaults = async ({ workflows, connections }: SavedSettings): Promise<readonly SettingsFault[]> => [
  ...workflowFaults(workflows),
  ...(await connectionFaults(connections)),
];
