import type { ToldRun } from "@quasit/api/internal";

import { ApiError } from "../api/client.js";
import { gapTexts, standingTexts } from "../run/notices.js";
import { statusLook } from "../runs/status.js";
import type { Call } from "../trace/call-tree.js";
import { failedCallText } from "../trace/failure.js";
import { callsOf } from "../trace/saved-calls.js";

import { type EachMinute, readEachMinute } from "./each-minute.js";

/** How long to wait before a run is asked for again that the server was too busy for. */
const busyMs = 1_000;

/** What a row says while its run is to be read, and once a read has failed since. */
export const readingText = "Reading the run…";
export const unreadText = "The run could not be read yet. It is tried again within a minute.";

/** The calls, each after those that it made, which ended before it. */
const byEnd = (calls: readonly Call[]): Call[] => calls.flatMap(call => [...byEnd(call.children), call]);

/** When a call ended, or not a number where that is not known, which is neither before nor after any time. */
const endOf = ({ startedAt, durationMs = NaN }: Call) => startedAt + durationMs;

/** How a run failed, as its page words it: the first call to fail and its error, or what else is told of its end. */
export function runDetail(told: ToldRun | "gone") {
  if (told === "gone") {
    return "The run is not there any more.";
  }
  const [first, ...later] = byEnd(callsOf(told.tree)).filter(
    ({ status, error, errorText }) => status === "failed" && (errorText ?? error) !== undefined,
  );
  const failed = first && later.reduce((one, other) => (endOf(other) < endOf(one) ? other : one), first);
  const [text = statusLook(told.run.status).word] = [...standingTexts(told), ...gapTexts(told)];
  return failed ? failedCallText(failed) : text;
}

type Texts = ReadonlyMap<string, string>;

const nothingRead: Texts = new Map();

/**
 * The details of failed runs, each read once with `read`, and one after the other, since the server reads two runs at
 * once for everybody and refuses another as busy. Such a one is asked for again a moment later. What else fails ends
 * the round, and the next one begins within the minute.
 */
export function detailReader(read: (runId: string) => Promise<string>) {
  let wanted: readonly string[] = [];
  const nextWanted = (texts: Texts) => wanted.find(runId => !texts.has(runId));

  async function readNext(): Promise<Texts> {
    const texts = details.snapshot().value ?? nothingRead;
    const runId = nextWanted(texts);
    try {
      return runId === undefined ? texts : new Map([...texts, [runId, await read(runId)]]);
    } catch (error) {
      if (error instanceof ApiError && error.code === "busy") {
        await new Promise(resolve => setTimeout(resolve, busyMs));
        return texts;
      }
      throw error;
    }
  }
  const details: EachMinute<Texts> = readEachMinute(readNext);
  return {
    ...details,
    /** Read the next of these runs. The screen asks again each time that it is drawn, so also after each answer. */
    want(runIds: readonly string[]) {
      wanted = runIds;
      const { value = nothingRead, error } = details.snapshot();
      if (error === undefined && nextWanted(value) !== undefined) {
        details.refresh();
      }
    },
  };
}
