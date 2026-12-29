import { useSyncExternalStore } from "react";

import { describe } from "../api/client.js";
import { followCommit, readPublished } from "../version/published.js";

import { taskRevert } from "./overlay.js";
import { draftWriter } from "./writer.js";
import { type DraftFiles, type DraftRead, readDraft } from "./server.js";

/**
 * The draft as the page knows it: whether it was read yet, or the server keeps none; its files as the page has them,
 * unsent changes and reverts included; why the last read failed; whether anything is not stored, why the last write
 * failed, and whether a revert waits to be stored. It has changes when its files are not empty.
 */
export interface DraftState {
  readonly status: "unread" | "off" | "read";
  /** The version the server gave the draft as last read or written. */
  readonly version: number;
  /** The commit it was made on, as last read or written; the deployed one for a draft without files. */
  readonly base: string;
  readonly files: DraftFiles;
  /** The files the server is known to hold, without what the page has not stored: the same map while they are. */
  readonly stored: DraftFiles;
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
  snapshot ??= { status, error, ...writer.state(), files: writer.overlay(), stored: writer.stored() };
  return snapshot;
}

/** Hear of each change of the draft, until the function it returns is called. */
export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The draft, for a component, which renders again when it changes. */
export const useDraftState = () => useSyncExternalStore(subscribe, draftState);

/** Whether the server is known to keep no draft, for a component that need not render again as the draft changes. */
export const useDraftsOff = () => useSyncExternalStore(subscribe, () => status === "off");

/** A publish or a rebase is in flight, which alone reads the draft until it has settled. */
let held = false;

/** Leave the reads of the draft to a flight, or let every screen read it again. */
export function holdDraft(on: boolean) {
  held = on;
}

/**
 * Read the draft again, unless something typed is not stored, when the writer's own conflict path is what reconciles,
 * or a publish or a rebase is in flight, which ends with a read of its own.
 */
export async function loadDraft() {
  if (!held && !writer.state().saving) {
    await readDraftNow();
  }
}

/**
 * Read the draft. A failed read keeps what was read before and says why. A draft with changes keeps its `base` through
 * a pull, so no read of it tells that another commit was deployed: each is followed by one of the commit, and settles
 * after it, on what this read answered.
 */
export async function readDraftNow(): Promise<DraftRead | "off" | { readonly error: string }> {
  const read = ++clock;
  const answer = await readDraft().catch((failed: unknown) => ({ error: describe(failed) }));
  if (read > applied) {
    applied = read;
    apply(answer);
  }
  await readPublished();
  return answer;
}

/** Take what a read of the draft answered, none newer having been applied. */
function apply(answer: DraftRead | "off" | { readonly error: string }) {
  if (answer !== "off" && "error" in answer) {
    error = answer.error;
  } else {
    writer.take(answer);
    if (answer !== "off") {
      status = "read";
      error = undefined;
    }
  }
  changed();
}

/** Text typed into the file at `path`, whose text in Published is `published`, none when Published has no such file. */
export const typed = (path: string, text: string, published: string | undefined) => {
  writer.type(path, text, published);
};

/**
 * Write `texts`, by path, into the draft at once, none taking its path out of it; a failure rejects, leaves nothing to
 * write, and the draft is read again.
 */
export const writeFiles = async (texts: ReadonlyMap<string, string | undefined>) => {
  try {
    await writer.write(texts);
  } catch (failed) {
    void loadDraft();
    throw failed;
  }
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
