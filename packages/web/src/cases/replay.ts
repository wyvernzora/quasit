import type { StartRunBody } from "@quasit/api";
import { type Case, replayBody } from "@quasit/catalog/case";

import { describe, type RunAnswer, unanswered } from "../api/client.js";
import { readRun, startRun } from "../api/runs.js";
import { overlayBody } from "../draft/check.js";
import type { DraftFiles } from "../draft/server.js";
import { runRefreshMs } from "../run/page.js";
import { mayHaveStartedText } from "../runs/words.js";
import { shortName } from "../tasks/sets.js";
import { refusedText } from "../workflows/actions.js";

/** What a replay came to: the run it started, ended, or why there is none to judge, such as the server's refusal. */
export type Replayed = { readonly ended: RunAnswer } | { readonly reason: string };

export interface Replay {
  readonly task: string;
  readonly saved: Case;
  /** The draft's files, which the run is started over when there are any. */
  readonly files: DraftFiles;
  readonly signal: AbortSignal;
}

/**
 * Replay a case and settle once its run has ended, or on nothing as soon as `signal` aborts. The server has no way to
 * stop a run, so one that was started then runs on, unwatched.
 */
export async function replay(options: Replay): Promise<Replayed | undefined> {
  const { signal } = options;
  if (signal.aborted) {
    return undefined;
  }
  const { promise: cancelled, resolve } = Promise.withResolvers<undefined>();
  const cancel = () => {
    resolve(undefined);
  };
  signal.addEventListener("abort", cancel);
  return Promise.race([runToItsEnd(options), cancelled]).finally(() => {
    signal.removeEventListener("abort", cancel);
  });
}

async function runToItsEnd({ task, saved, files, signal }: Replay): Promise<Replayed | undefined> {
  // The generated type wants lists that may be changed, which sending them does not need.
  const body = { ...replayBody(task, saved), ...overlayBody(files) } as StartRunBody;
  let runId: string;
  try {
    ({ runId } = await startRun(body));
  } catch (error) {
    return { reason: refusalText(error, task) };
  }
  return waitForEnd(runId, signal).catch((error: unknown) => ({ reason: describe(error) }));
}

/** Why no run of `task` is known to have started: the server's refusal, or that it did not answer. */
const refusalText = (error: unknown, task: string) =>
  unanswered(error) ? mayHaveStartedText(shortName(task)) : refusedText(describe(error));

/** Read the run as the test panel does, at once and then at its interval until it has ended; a failed read rejects. */
async function waitForEnd(runId: string, signal: AbortSignal) {
  while (!signal.aborted) {
    const ended = await readRun(runId);
    if (ended.run.status !== "running") {
      return { ended };
    }
    await new Promise(resolve => setTimeout(resolve, runRefreshMs));
  }
  return undefined;
}
