import type { Fence } from "./attempts.js";
import { unlessAborted } from "./gate.js";
import { CancellationRequestedError } from "./requested.js";

/**
 * What the action comes to, unless it is refused since somebody asked for the run to be cancelled. That says nothing of
 * the action, and as its failure it could end the run before the cancellation does. So the gate is closed, if it was
 * not yet, and this settles only once `signal` aborts, by its reason. The action holds nothing meanwhile.
 */
export async function unlessRequested<Result>(
  fence: Pick<Fence, "close">,
  signal: AbortSignal,
  action: () => Promise<Result>,
): Promise<Result> {
  try {
    return await action();
  } catch (error) {
    if (!(error instanceof CancellationRequestedError)) {
      throw error;
    }
  }
  fence.close();
  return unlessAborted(signal, new Promise<never>(() => undefined));
}
