import { pipeline } from "node:stream/promises";

/** The engine's default byte budget for one run, which the run's input alone may not exceed. */
export const maxInputBytes = 1048576;

class TooLarge extends Error {}

/**
 * Read stdin to its end as UTF-8. Resolves undefined past `maxInputBytes`. Rejects when `signal`
 * aborts. Either way stdin is destroyed, so a writer that never closes it cannot hold the process.
 */
export async function readStdin(stdin: NodeJS.ReadableStream, signal: AbortSignal | undefined) {
  const chunks: Buffer[] = [];
  let total = 0;
  async function collect(source: AsyncIterable<Buffer | string>) {
    for await (const chunk of source) {
      const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      total += bytes.byteLength;
      if (total > maxInputBytes) throw new TooLarge();
      chunks.push(bytes);
    }
  }
  try {
    await pipeline(stdin, collect, signal ? { signal } : {});
  } catch (error) {
    if (error instanceof TooLarge) return undefined;
    throw error;
  }
  return Buffer.concat(chunks).toString("utf8");
}
