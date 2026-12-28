import type { LogEntry } from "../triggers/run.js";

/** Hand each entry to the host's sink. A sink that throws or rejects must not stop the server. */
export function logSink(sink: (entry: LogEntry) => unknown) {
  return (entry: LogEntry) => {
    try {
      void Promise.resolve(sink(entry)).catch(() => undefined);
    } catch {
      // Dropped, like a line that cannot be written.
    }
  };
}
