import type { ToldRun } from "@quasit/api/internal";

import { gapTexts, standingTexts } from "../run/notices.js";
import { statusLook } from "../runs/status.js";
import { createStore } from "../saved/store.js";
import type { Call } from "../trace/call-tree.js";
import { failedCallText } from "../trace/failure.js";
import { callsOf } from "../trace/saved-calls.js";

/** How many runs are read at once. */
export const detailReads = 5;

/** What a row says while its run is read, and when it could not be. */
export const readingText = "Reading the run…";
export const unreadText = "The run could not be read.";

/** The calls, each after those that it made, which ended before it. */
const byEnd = (calls: readonly Call[]): Call[] => calls.flatMap(call => [...byEnd(call.children), call]);

/** How a run failed, as its page words it: the first call to fail and its error, or what else is told of its end. */
export function runDetail(told: ToldRun | "gone") {
  if (told === "gone") {
    return "The run is not there any more.";
  }
  const failed = byEnd(callsOf(told.tree)).find(
    ({ status, error, errorText }) => status === "failed" && (errorText ?? error) !== undefined,
  );
  const [text = statusLook(told.run.status).word] = [...standingTexts(told), ...gapTexts(told)];
  return failed ? failedCallText(failed) : text;
}

/**
 * The details of failed runs, each read once with `read` while the page is loaded, at most `detailReads` at a time, in
 * the order they were last asked for. A run still waiting its turn when it is no longer asked for is not read. A read
 * that fails leaves `unreadText`.
 */
export function detailReader(read: (runId: string) => Promise<string>) {
  const started = new Set<string>();
  let queue: readonly string[] = [];
  let reading = 0;
  const { store, set } = createStore<ReadonlyMap<string, string>>(new Map());

  async function readOne(runId: string) {
    const text = await read(runId).catch(() => unreadText);
    reading -= 1;
    set(new Map([...store.snapshot(), [runId, text]]));
    readNext();
  }

  function readNext() {
    for (const runId of queue.slice(0, detailReads - reading)) {
      started.add(runId);
      reading += 1;
      void readOne(runId);
    }
    queue = queue.filter(runId => !started.has(runId));
  }
  return {
    ...store,
    /** Read each of `runIds` whose read has not started, and none other that was waiting. */
    want(runIds: readonly string[]) {
      queue = runIds.filter(runId => !started.has(runId));
      readNext();
    },
  };
}
