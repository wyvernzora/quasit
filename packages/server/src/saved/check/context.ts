import { createHash } from "node:crypto";

import { encodeJson } from "../../durable/encode-json.js";
import type { Digest } from "../identity/ids.js";
import type { Named } from "../link/members.js";

/** Change it whenever a checker, a compiler among them, can find something else for the same input. */
export const checkersVersion = 2;

const maxTextBytes = 16 * 1024 * 1024;

export interface ConnectionContext extends Named {
  /** Which server it leads to, without a credential. */
  readonly destination: string;
  /** Changes whenever the tools of the server or their contracts may have. */
  readonly contracts: string;
}

/** What a test may do and which answers it is given, where the scope of the check is a test. */
export interface TestContext {
  readonly permissions: Digest;
  readonly fixtures: Digest;
}

/**
 * Everything beside the snapshot that a verdict depends on, as the server itself reads it. A generation is opaque text
 * that is another one after each change. It holds no credential.
 */
export interface CheckContext {
  /** Of a stored version of the settings. With the `id` of any other, no evidence can be stored. */
  readonly settings: { readonly id: string; readonly digest: string };
  readonly generations: {
    readonly policy: string;
    readonly permissions: string;
    readonly credentials: string;
    readonly builtins: string;
  };
  readonly builtins: readonly Named[];
  readonly connections: readonly ConnectionContext[];
  /** Of the scope, by `contextFor`. */
  readonly test?: TestContext;
}

const sortedRows = (rows: readonly (readonly string[])[]) =>
  rows.map(row => JSON.stringify(row)).sort((one, other) => (one < other ? -1 : Number(one > other)));

/**
 * The `contextId` of a check. The order of the lists does not matter. Anything else that differs gives another one, so
 * that two checks which may come to different verdicts are never taken for the same.
 */
export function contextIdOf(context: CheckContext, version = checkersVersion): string {
  const { settings, generations, builtins, connections, test } = context;
  const { policy, permissions, credentials } = generations;
  const text = encodeJson(
    [
      "quasit saved check context",
      version,
      [settings.id, settings.digest],
      [policy, permissions, credentials, generations.builtins],
      sortedRows(builtins.map(({ id, name }) => [id, name])),
      sortedRows(connections.map(({ id, name, destination, contracts }) => [id, name, destination, contracts])),
      test ? [test.permissions, test.fixtures] : null,
    ],
    maxTextBytes,
  );
  return createHash("sha256").update(text).digest("hex");
}
