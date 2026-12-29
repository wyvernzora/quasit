import { useSyncExternalStore } from "react";

import { describe } from "../api/client.js";
import { followCommit } from "../version/published.js";

import { taskRevert } from "./overlay.js";
import { draftWriter } from "./writer.js";
import { type DraftFiles, readDraft } from "./server.js";

/**
 * The draft as the page knows it: whether it was read yet, or the server keeps none; its files as the page has them,
 * unsent changes and reverts included; why the last read failed; whether anything is not stored, why the last write
 * failed, and whether a revert waits to be stored. It has changes when its files are not empty.
 */
export interface DraftState {
  readonly status: "unread" | "off" | "read";
  readonly files: DraftFiles;
  readonly error: string | undefined;
  readonly saving: boolean;
  readonly failure: string | undefined;
  readonly reverting: boolean;
}

let status: DraftState["status"] = "unread";
let error: string | undefined;
let snapshot: DraftState | undefined;
const listeners = new Set<() => void>();

/**
 * The order of what the server answered: each read draws a number as it begins, and each answer to a write a number
 * as it comes, so that an answer to a read applies only when nothing begun or answered after it has applied.
 */
let clock = 0;
let applied = 0;

function changed() {
  snapshot = undefined;
  for (const listener of listeners) {
    listener();
  }
}

const writer = draftWriter(changed, news => {
  applied = ++clock;
  if (news === "off") {
    status = "off";
    error = undefined;
  } else {
    void followCommit(news.base);
  }
});

/** The draft as it stands now. */
export function draftState(): DraftState {
  snapshot ??= { status, error, ...writer.state(), files: writer.overlay() };
  return snapshot;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The draft, for a component, which renders again when it changes. */
export const useDraftState = () => useSyncExternalStore(subscribe, draftState);

/** Whether the server is known to keep no draft, for a component that need not render again as the draft changes. */
export const useDraftsOff = () => useSyncExternalStore(subscribe, () => status === "off");

/**
 * Read the draft again, unless something typed is not stored, when the writer's own conflict path is what reconciles.
 * A failed read keeps what was read before and says why. Settles once the page also shows the commit the draft is on,
 * or has asked the server for it.
 */
export async function loadDraft() {
  if (writer.state().saving) {
    return;
  }
  const read = ++clock;
  const answer = await readDraft().catch((failed: unknown) => ({ error: describe(failed) }));
  if (read < applied) {
    return;
  }
  applied = read;
  if (answer === "off") {
    writer.take(answer);
  } else if ("error" in answer) {
    error = answer.error;
  } else {
    writer.take(answer);
    status = "read";
    error = undefined;
  }
  changed();
  if (answer !== "off" && !("error" in answer)) {
    await followCommit(answer.base);
  }
}

/** Text typed into the file at `path`, whose text in Published is `published`, none when Published has no such file. */
export const typed = (path: string, text: string, published: string | undefined) => {
  writer.type(path, text, published);
};

/**
 * Revert the task at `path`, Published's tasks being at `published`: every file of the task's in the draft as it is
 * read, stored and unsent alike; `done` once that is stored.
 */
export const revertTask = (path: string, published: readonly string[], done: () => void) => {
  writer.revert(taskRevert(path, published), done);
};

/** Revert every change, any another window stored meanwhile too; `done` once that is stored. */
export const revertAll = (done: () => void) => {
  writer.revert(() => true, done);
};

/** Send again what a failed write or revert left pending. */
export const retry = () => {
  writer.retry();
};

/** Whether closing the page must ask first: while anything typed or reverted is not stored, which it would lose. */
export const asksBeforeLeaving = (draft: Pick<DraftState, "saving">) => draft.saving;
