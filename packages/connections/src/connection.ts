import type { JsonObject, ToolSource } from "@quasit/core";

/** A loaded connection. The host closes it after the engine. */
export interface Connection {
  readonly source: ToolSource;
  close(): Promise<void>;
}

/**
 * Builds one connection from an entry that names this driver. `path` is the entry's JSON Pointer in the file.
 * Building acquires nothing: no socket, timer, file or process. The connection acquires what it needs
 * when it is first used, because a later entry can fail the load, and then no connection is returned or closed.
 */
export type ConnectionDriver = (
  name: string,
  entry: JsonObject,
  env: Readonly<Record<string, string | undefined>>,
  path: string,
) => Connection;

export interface Connections {
  /** Pass to `createEngine({ sources })`. */
  readonly sources: readonly ToolSource[];
  /** Close every connection. Call it after closing the engine. */
  readonly close: () => Promise<void>;
}
