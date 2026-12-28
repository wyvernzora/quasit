import type { RunAnswer } from "../api/client.js";
import { writeBanner } from "../trace/call-facts.js";
import { endedText, failedCallText, firstFailed, runError } from "../trace/failure.js";
import { statusLook } from "../runs/status.js";
import { callTree } from "../trace/call-tree.js";

/** How many runs are read at once. */
export const detailReads = 5;

/** What a row says while its run is read, and when it could not be. */
export const readingText = "Reading the run…";
export const unreadText = "The run could not be read.";

/**
 * How a failed run failed, as the run page words it: the first call to fail and its error, or the run's error, then
 * that a write had already completed when the run page's banner says so.
 */
export function runDetail({ run, events }: RunAnswer) {
  const calls = callTree(events, run.status);
  const failed = firstFailed(calls);
  const error = runError(events, calls);
  const words = failed ? failedCallText(failed) : error === undefined ? statusLook(run.status).word : endedText(error);
  if (writeBanner(calls, run.status) === undefined) {
    return words;
  }
  return (words.endsWith(".") ? words : words + ".") + " A write had already completed.";
}

/**
 * The details of failed runs, each read once with `load` while the page is loaded, at most `detailReads` at a time,
 * in the order they were last asked for. A run still waiting its turn when it is no longer asked for is not read. A
 * read that fails leaves `unreadText`.
 */
export function detailReader(load: (runId: string) => Promise<RunAnswer>) {
  const details = new Map<string, string>();
  const started = new Set<string>();
  let queue: readonly string[] = [];
  const listeners = new Set<() => void>();
  let reading = 0;
  let version = 0;
  const pump = () => {
    while (reading < detailReads) {
      const runId = queue[0];
      if (runId === undefined) {
        return;
      }
      queue = queue.slice(1);
      started.add(runId);
      reading++;
      void load(runId)
        .then(runDetail)
        .catch(() => unreadText)
        .then(text => {
          reading--;
          details.set(runId, text);
          version++;
          for (const listener of listeners) {
            listener();
          }
          pump();
        });
    }
  };
  return {
    /** Read each of `runIds` whose read has not started, and none other that was waiting. */
    want(runIds: readonly string[]) {
      queue = runIds.filter(runId => !started.has(runId));
      pump();
    },
    /** A run's detail, or the reading word until it is read. */
    detail: (runId: string) => details.get(runId) ?? readingText,
    snapshot: () => version,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
