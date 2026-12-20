import type { JsonObject, ToolSource } from "@quasit/core";

/** A loaded connection. The host closes it after the engine. */
export interface Connection {
  readonly source: ToolSource;
  close(): Promise<void>;
}

/** Builds one connection of a type from its entry. `path` is the entry's JSON Pointer in the file. */
export type ConnectionType = (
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
