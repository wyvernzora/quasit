import { errors } from "jose";

import { describe } from "../../server/stages.js";
import type { LogEntry } from "../../server/log-sink.js";

/** What a log is told of tokens: each thing once until it changes, and nothing of a token but why it is refused. */
export function tokenLog(log: (entry: LogEntry) => unknown) {
  let refusedFor: string | undefined;
  let areKeysMissing = false;
  return {
    accepted() {
      refusedFor = undefined;
    },
    /** The claim is a name that the check has, and not one of the token's. */
    refused(code: string, claim?: string) {
      const reason = [code, claim].join(" ");
      if (reason !== refusedFor) {
        refusedFor = reason;
        log({ level: "warn", msg: "token refused", code, ...(claim !== undefined && { claim }) });
      }
    },
    keysMissing(error: unknown) {
      if (!areKeysMissing) {
        areKeysMissing = true;
        // What `fetch` throws has the code of the system call or of TLS in its cause.
        const cause = error instanceof Error && !(error instanceof errors.JOSEError) ? error.cause : error;
        log({ level: "error", msg: "token keys unavailable", error: describe(cause, "The keys could not be read") });
      }
    },
    keysRead() {
      if (areKeysMissing) {
        areKeysMissing = false;
        log({ level: "info", msg: "token keys available" });
      }
    },
  };
}
