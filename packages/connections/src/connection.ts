import type { JsonObject, ToolSource } from "@quasit/core";

/** A loaded connection. The host closes it after the engine. */
export interface Connection {
  readonly source: ToolSource;
  close(): Promise<void>;
}

/** Why a secret's name holds no value a connection can send now. */
export type SecretProblem = "secret_missing" | "secret_unreadable" | "secrets_off";

/** The value the host keeps under a secret's name now, or why it has none. */
export type Secrets = (name: string) => { readonly value: string } | SecretProblem;

/**
 * Builds one connection from an entry that names this driver. `path` is the entry's JSON Pointer in the file.
 * Building acquires nothing: no socket, timer, file or process. The connection acquires what it needs
 * when it is first used, because a later entry can fail the load, and then no connection is returned or closed.
 */
export type ConnectionDriver = (name: string, entry: JsonObject, secrets: Secrets, path: string) => Connection;

export interface Connections {
  /** Pass to `createEngine({ sources })`. */
  readonly sources: readonly ToolSource[];
  /** Close every connection. Call it after closing the engine. */
  readonly close: () => Promise<void>;
}
