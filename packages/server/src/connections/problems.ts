import { type ConnectionDriver, type Connections, connectionsOf, SecretError, type Secrets } from "@quasit/connections";
import type { JsonObject } from "@quasit/core";

/** Why a connection cannot be used now. It has nothing of what the connection was to be built from. */
export class ConnectionProblem {
  constructor(readonly code: string) {}
}

/** What builds connections: the drivers by the name that an entry gives as `driver`, and the server's secrets. */
export interface Building {
  readonly drivers: Readonly<Record<string, ConnectionDriver>>;
  readonly secrets: Secrets;
}

/** Build one connection with the server's secrets, which contacts nothing, or say what its secret lacks. */
export function buildConnection(
  name: string,
  entry: JsonObject,
  { drivers, secrets }: Building,
): Connections | ConnectionProblem {
  try {
    return connectionsOf({ [name]: entry }, secrets, drivers);
  } catch (error) {
    if (!(error instanceof SecretError)) {
      throw error;
    }
    return new ConnectionProblem(error.code);
  }
}
