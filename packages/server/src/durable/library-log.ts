import type { DBOSConfig } from "@dbos-inc/dbos-sdk";

import type { LogEntry } from "../server/log-sink.js";

import { SafeFailure } from "./safe-failure.js";

type LibraryLogger = NonNullable<DBOSConfig["logger"]>;

/** Without one, as in a test that launches the library alone, nothing is written. */
export type LibraryLog = ((entry: LogEntry) => void) | undefined;

/** What the library logs, told without a word of it: its text can name the host, the user or a statement. */
export function libraryLogger(log: LibraryLog): LibraryLogger {
  const writing =
    (line: LogEntry): LibraryLogger["error"] =>
    (entry, metadata) => {
      try {
        // How a run of ours ended, which has a line of its own if it is due one.
        if (metadata?.error instanceof SafeFailure) {
          return;
        }
        const code = codeOf(entry) ?? codeOf(metadata?.error);
        log?.({ ...line, ...(code !== undefined && { code }) });
      } catch {
        // Dropped. The library would take it for a failure of what it was doing.
      }
    };
  return {
    debug: () => undefined,
    info: () => undefined,
    warn: writing({ level: "warn", msg: "library warning" }),
    error: writing({ level: "error", msg: "library error" }),
  };
}

function codeOf(from: unknown) {
  const code = from instanceof Object && "code" in from ? from.code : undefined;
  return typeof code === "string" && /^[A-Z0-9_]{2,40}$/.test(code) ? code : undefined;
}
