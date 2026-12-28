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

/** What a detail reader's functions share: the details read, the runs started and waiting, and who listens. */
interface DetailReaderState {
  readonly details: Map<string, string>;
  readonly started: Set<string>;
  queue: readonly string[];
  readonly listeners: Set<() => void>;
  reading: number;
  version: number;
}

/** Start the runs waiting, at most `detailReads` at a time, each telling the listeners once it is read. */
function pump(reader: DetailReaderState, load: (runId: string) => Promise<RunAnswer>) {
  while (reader.reading < detailReads) {
    const runId = reader.queue[0];
    if (runId === undefined) {
      return;
    }
    reader.queue = reader.queue.slice(1);
    reader.started.add(runId);
    reader.reading++;
    void load(runId)
      .then(runDetail)
      .catch(() => unreadText)
      .then(text => {
        reader.reading--;
        reader.details.set(runId, text);
        reader.version++;
        for (const listener of reader.listeners) {
          listener();
        }
        pump(reader, load);
      });
  }
}

/** Add `listener`, returning what removes it. */
function subscribe(listeners: Set<() => void>, listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The details of failed runs, each read once with `load` while the page is loaded, at most `detailReads` at a time,
 * in the order they were last asked for. A run still waiting its turn when it is no longer asked for is not read. A
 * read that fails leaves `unreadText`.
 */
export function detailReader(load: (runId: string) => Promise<RunAnswer>) {
  const reader: DetailReaderState = {
    details: new Map<string, string>(),
    started: new Set<string>(),
    queue: [],
    listeners: new Set<() => void>(),
    reading: 0,
    version: 0,
  };
  return {
    /** Read each of `runIds` whose read has not started, and none other that was waiting. */
    want(runIds: readonly string[]) {
      reader.queue = runIds.filter(runId => !reader.started.has(runId));
      pump(reader, load);
    },
    /** A run's detail, or the reading word until it is read. */
    detail: (runId: string) => reader.details.get(runId) ?? readingText,
    snapshot: () => reader.version,
    subscribe: (listener: () => void) => subscribe(reader.listeners, listener),
  };
}
