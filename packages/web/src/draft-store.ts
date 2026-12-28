import { useSyncExternalStore } from "react";

import { describe } from "./api.js";
import { recreatedText } from "./draft-words.js";
import { draftWriter } from "./draft-writer.js";
import { type DraftFiles, readDraft } from "./server-drafts.js";

/**
 * The draft as the page knows it: whether it was read yet, or the server keeps none; its version, 0 while there is
 * none, and its files as the page has them, unsent changes included; why the last read failed; whether anything typed
 * is not stored, and why the last write failed. It has changes when its files are not empty.
 */
export interface DraftState {
  readonly status: "unread" | "off" | "read";
  readonly version: number;
  readonly files: DraftFiles;
  readonly error: string | undefined;
  readonly saving: boolean;
  readonly failure: string | undefined;
}

let status: DraftState["status"] = "unread";
let error: string | undefined;
let snapshot: DraftState | undefined;
const listeners = new Set<() => void>();
let notice: (text: string) => void = () => undefined;

/**
 * The order of what the server answered: each read draws a number as it begins, and each answer to a write a number
 * as it comes, so that an answer to a read applies only when nothing begun or answered after it has applied.
 */
let [clock, applied] = [0, 0];

function changed() {
  snapshot = undefined;
  for (const listener of listeners) listener();
}

const writer = draftWriter(changed, recreated => {
  applied = ++clock;
  if (recreated) notice(recreatedText);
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

/** Say the draft's own news, such as that it was made again, through `say`. */
export function onNotice(say: (text: string) => void) {
  notice = say;
}

/**
 * Read the draft again, unless something typed is not stored, when the writer's own conflict path is what reconciles.
 * A failed read keeps what was read before and says why.
 */
export async function loadDraft() {
  if (writer.state().saving) return;
  const read = ++clock;
  const answer = await readDraft().catch((failed: unknown) => ({ error: describe(failed) }));
  if (read < applied) return;
  applied = read;
  if (answer === "off") [status, error] = ["off", undefined];
  else if ("error" in answer) error = answer.error;
  else {
    writer.take(answer);
    [status, error] = ["read", undefined];
  }
  changed();
}

/** Text typed into the file at `path`, whose text in Published is `published`, none when Published has no such file. */
export const typed = (path: string, text: string, published: string | undefined) => {
  writer.type(path, text, published);
};

/** Send again what a failed write left unsent. */
export const retry = () => {
  writer.retry();
};

/** Whether any text typed into the page is not stored, which closing the window would lose. */
export const anySaving = () => writer.state().saving;
