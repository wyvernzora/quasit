import { UnknownCommitError } from "../../store/lock/decision.js";
import type { LogEntry } from "../../server/log-sink.js";

/** Do the work and answer what it comes to, or nothing if it failed. */
export type Trying = <Result>(what: LogEntry, work: () => Promise<Result>) => Promise<Result | undefined>;

/**
 * Of what fails the log is told once until it works again, without the error, which can hold anything. Only a lost commit
 * comes out, since the lock is lost with it.
 */
export function tryingOn(log: (entry: LogEntry) => void): Trying {
  const failed = new Set<string>();
  return async (what, work) => {
    const key = JSON.stringify(what);
    try {
      const result = await work();
      failed.delete(key);
      return result;
    } catch (error) {
      if (error instanceof UnknownCommitError) {
        throw error;
      }
      if (!failed.has(key)) {
        failed.add(key);
        log({ level: "error", code: "notices_unavailable", ...what });
      }
      return undefined;
    }
  };
}
