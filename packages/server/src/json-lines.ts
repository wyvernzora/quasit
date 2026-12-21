/** Write each entry as one JSON line. A line that cannot be written is dropped and must not change what the server does. */
export function jsonLines(log: (line: string) => unknown) {
  return (entry: Record<string, unknown>) => {
    try {
      // A host may pass an asynchronous writer, whose promise can reject.
      void Promise.resolve(log(JSON.stringify(entry))).catch(() => undefined);
    } catch {
      // Dropped.
    }
  };
}
