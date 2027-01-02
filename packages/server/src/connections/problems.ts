import { type ConnectionDriver, type Connections, connectionsOf, SecretError, type Secrets } from "@quasit/connections";
import { type JsonObject, namespace, type TaskRevision } from "@quasit/core";

/** What the server runs now, which the connections are checked against. */
export interface Deployed {
  readonly tasks: ReadonlyMap<string, TaskRevision>;
  readonly mounts: readonly string[];
}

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
