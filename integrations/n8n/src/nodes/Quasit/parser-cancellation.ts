import { ItemError } from "./item-error.js";

/** Some n8n hosts keep running after cancellation. Stop waiting and ignore late completions. */
export async function awaitParser<T>(signal: AbortSignal | undefined, start: () => Promise<T>) {
  if (!signal) return start();
  signal.throwIfAborted();
  const aborted = Promise.withResolvers<never>();
  const onAbort = () => {
    aborted.reject(new ItemError("Quasit output parsing interrupted."));
  };
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    return await Promise.race([start(), aborted.promise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
