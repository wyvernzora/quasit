import { useSyncExternalStore } from "react";

import { describe, get } from "../api/client.js";
import { forgetCommitFiles } from "../task/history/commit-files.js";

import type { CommitAnswer } from "./commit.js";

/**
 * Published as the page shows it: what `GET /commit` answered, or why no read of it succeeded yet; and how many
 * times another commit replaced the one shown, which is the key of every screen that reads Published's data.
 */
export interface PublishedState {
  readonly answer?: CommitAnswer;
  readonly error?: string;
  readonly round: number;
}

let state: PublishedState = { round: 0 };
const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function change(next: PublishedState) {
  state = next;
  for (const listener of listeners) {
    listener();
  }
}

export const publishedState = () => state;

/** Published, for a component, which renders again when another commit is shown. */
export const usePublished = () => useSyncExternalStore(subscribe, publishedState);

/** Show `answer`; another commit than the one shown, or one read after a failure, drops all kept until then. */
function show(answer: CommitAnswer) {
  if (state.answer === undefined && state.error === undefined) {
    change({ answer, round: 0 });
  } else if (state.answer === undefined || state.answer.commit !== answer.commit) {
    forgetCommitFiles();
    change({ answer, round: state.round + 1 });
  }
}

async function readCommit() {
  try {
    show(await get<CommitAnswer>("/commit"));
  } catch (error) {
    if (state.answer === undefined) {
      change({ ...state, error: describe(error) });
    }
  }
}

/** The end of the last read asked for, which the next one waits for. */
let lastRead = Promise.resolve();
/** The read that waits for the one in flight; whoever asks meanwhile shares it. */
let waiting: Promise<void> | undefined;

/**
 * Read `GET /commit` and show what it answers, one read at a time; settles once a read begun after this was asked for
 * has ended. A failed read changes nothing.
 */
export function readPublished() {
  waiting ??= lastRead.then(() => {
    waiting = undefined;
    return readCommit();
  });
  lastRead = waiting;
  return waiting;
}

/** Follow the server to `commit`, which an answer named as the deployed one: read again unless the page shows it. */
export async function followCommit(commit: string) {
  await lastRead;
  if (state.answer?.commit !== commit) {
    await readPublished();
  }
}
