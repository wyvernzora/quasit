import type { WorkspaceSnapshot } from "@quasit/catalog";
import { type ConnectionDriver, type Connections, connectionsOf, SecretError, type Secrets } from "@quasit/connections";
import { type JsonObject, namespace } from "@quasit/core";

import type { WorkspaceProblem } from "../workspace/problem.js";

/** What the server runs now, which the connections are checked against, and why it is nothing if its files do not load. */
export type Deployed = Pick<WorkspaceSnapshot, "tasks" | "mounts"> & { readonly problem?: WorkspaceProblem };

/** Where the settings document keeps the connections. */
export const connectionsPath = "/settings/connections";

/**
 * Why a connection cannot be used now: its code, the JSON Pointer of what breaks the rule, and the rule at that path.
 * The rule names no value but the connection's name and a secret's, both of which passed a name rule.
 */
export class ConnectionProblem {
  readonly message: string;
  constructor(
    readonly name: string,
    readonly code: string,
    readonly path: string,
    rule: string,
  ) {
    this.message = rule + " at " + path;
  }
}

/** What builds connections: the drivers by the name that an entry gives as `driver`, and the server's secrets. */
export interface Building {
  readonly drivers: Readonly<Record<string, ConnectionDriver>>;
  readonly secrets: Secrets;
}

/**
 * Build one connection of a stored document with the server's secrets, which contacts nothing, or name why it cannot
 * be built. The document passed the shape check, so only its secret can fail here.
 */
export function buildConnection(
  name: string,
  entry: JsonObject,
  { drivers, secrets }: Building,
): Connections | ConnectionProblem {
  try {
    return connectionsOf({ [name]: entry }, secrets, drivers, connectionsPath);
  } catch (error) {
    if (!(error instanceof SecretError)) {
      throw error;
    }
    return new ConnectionProblem(name, error.code, error.path, error.message);
  }
}

/**
 * Why the deployed tasks leave no room for the connection `name`: a mount of that name would bind every tool of the
 * connection, and a task named inside its namespace would share a name with one of them.
 */
export function takenName(name: string, { mounts, tasks }: Deployed) {
  const at = connectionsPath + "/" + name;
  if (mounts.includes(name)) {
    return new ConnectionProblem(name, "taken_by_mount", at, "A deployed mount takes the name of the connection");
  }
  for (const task of tasks.keys()) {
    if (namespace(task) === name) {
      return new ConnectionProblem(
        name,
        "taken_by_task",
        at,
        "A deployed task is named inside the namespace of the connection",
      );
    }
  }
  return undefined;
}

/** Whether a deployed task binds a tool of the connection `name`: a target in its namespace that is no task. */
export function bound(name: string, tasks: Deployed["tasks"]) {
  for (const task of tasks.values()) {
    for (const { target } of task.manifest.tools ?? []) {
      if (namespace(target) === name && !tasks.has(target)) {
        return true;
      }
    }
  }
  return false;
}
