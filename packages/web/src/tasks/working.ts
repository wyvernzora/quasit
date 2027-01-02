import { useSyncExternalStore } from "react";

import { ApiError, describe } from "../api/client.js";
import { listOverlaidTasks, listTasks } from "../api/workspace.js";
import { overlayBody } from "../draft/overlay.js";
import type { DraftFiles } from "../draft/server.js";
import * as draft from "../draft/store.js";
import * as published from "../version/published.js";
import type { Outcome } from "../reads/poll-state.js";
import { pathedLoadErrorText } from "../task/code/problems.js";

import type { TasksAnswer } from "./entries.js";

/**
 * Published's tasks, for what describes the deployed commit whatever the draft holds. One that does not load fails the
 * read: what it binds is not known, so nobody could be told what a workflow reaches or a connection is used by.
 */
export async function publishedTasks() {
  const answer = await listTasks();
  const [broken] = answer.unloaded;
  if (broken) {
    throw new ApiError(400, "invalid", pathedLoadErrorText(broken));
  }
  return answer;
}

/** The tasks of the working state, which the page shows wherever it lists or describes tasks. */
export interface WorkingTasks {
  /** The tasks as last read, or Published's when no read with the draft's changes succeeded at this commit. */
  readonly data: TasksAnswer | undefined;
  /** Published's own, which tell a task the draft adds from one it changes. */
  readonly published: TasksAnswer | undefined;
  /** Why the last read failed, while `data` is what was read before. */
  readonly error?: string | undefined;
  /** Whether what is held answers for the files the draft stores now, not for those it stored before. */
  readonly settled: boolean;
}

/** What the tasks are read for: a deployed commit, by its round, and the files stored in the draft. */
interface Wanted {
  readonly round: number;
  readonly files: DraftFiles;
  readonly text: string;
}

const unread: WorkingTasks = { data: undefined, published: undefined, settled: false };
let state = unread;
let asked: Wanted | undefined;
let latest = 0;
const listeners = new Set<() => void>();

function change(next: WorkingTasks) {
  state = next;
  for (const listener of listeners) {
    listener();
  }
}

/** What to read for as the draft and Published stand, none until the first read of the draft has ended. */
function wanted(): Wanted | undefined {
  const { status, error, stored } = draft.draftState();
  if (status === "unread" && error === undefined) {
    return undefined;
  }
  const { round } = published.publishedState();
  if (asked?.round === round && asked.files === stored) {
    return asked;
  }
  return { round, files: stored, text: JSON.stringify(overlayBody(stored)) };
}

const why = (error: unknown) =>
  error instanceof ApiError && error.code === "overlays_off"
    ? "The server was started without --overlays, so it does not read them with the draft’s changes"
    : describe(error);

const outcomeOf = (read: Promise<TasksAnswer>): Promise<Outcome<TasksAnswer>> =>
  read.then(
    data => ({ data }),
    (error: unknown) => ({ error: why(error) }),
  );

const dataOf = (outcome: Outcome<TasksAnswer>) => ("data" in outcome ? outcome.data : undefined);

/** Read the tasks for `want`, and Published's own unless `held`; an answer a later read overtook is dropped. */
async function read(want: Wanted, held: TasksAnswer | undefined) {
  asked = want;
  const request = ++latest;
  const deployed = held ? Promise.resolve({ data: held }) : outcomeOf(listTasks());
  const working = want.files.size > 0 ? outcomeOf(listOverlaidTasks(overlayBody(want.files))) : deployed;
  const [own, outcome] = await Promise.all([deployed, working]);
  if (request !== latest) {
    return;
  }
  const known = dataOf(own) ?? state.published;
  change(
    "data" in outcome
      ? { data: outcome.data, published: known, settled: true }
      : { data: state.data ?? known, published: known, error: outcome.error, settled: true },
  );
}

/** Read again when the draft's stored files or the deployed commit are others than those last read for. */
function follow() {
  const want = wanted();
  if (want === undefined || want === asked) {
    return;
  }
  const sameCommit = asked?.round === want.round;
  if (sameCommit && asked?.text === want.text) {
    asked = want;
    return;
  }
  change(sameCommit ? { ...state, settled: false } : unread);
  void read(want, want.files.size > 0 ? state.published : undefined);
}

draft.subscribe(follow);
published.subscribe(follow);

/** Read the tasks again, as after a failure, or as a working tree changes on disk unseen. */
export function reloadTasks() {
  const want = wanted();
  if (want !== undefined) {
    void read(want, undefined);
  }
}

export const workingState = () => state;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The working state's tasks, for a component, which renders again when they change. */
export const useWorkingTasks = () => useSyncExternalStore(subscribe, workingState);
