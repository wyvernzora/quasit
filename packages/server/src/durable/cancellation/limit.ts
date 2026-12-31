import { addAbortListener } from "node:events";

/**
 * Do the work with a signal that aborts once the time is up or `stopping` aborts. Not with `AbortSignal.any`, which
 * keeps some memory on a `stopping` that lives on, for each piece of work that is over.
 */
export async function limited<Result>(
  { stopping, limitMs }: { readonly stopping: AbortSignal; readonly limitMs: number },
  work: (signal: AbortSignal) => Promise<Result>,
): Promise<Result> {
  stopping.throwIfAborted();
  const controller = new AbortController();
  const abort = () => {
    controller.abort();
  };
  const timer = setTimeout(abort, limitMs);
  const listener = addAbortListener(stopping, abort);
  try {
    return await work(controller.signal);
  } finally {
    clearTimeout(timer);
    listener[Symbol.dispose]();
  }
}
