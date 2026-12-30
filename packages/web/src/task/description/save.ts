import * as api from "@quasit/api";

import { describe, via } from "../../api/client.js";
import { type DraftState, draftState, writeFiles } from "../../draft/store.js";
import { writeFailure } from "../../draft/words.js";
import { descriptionOf, setDescription } from "../../manifest/description.js";

/** What came of a save: what the toast says, none when there was nothing to write, or why nothing was saved. */
export type Saved = { readonly news: string | undefined } | { readonly refusal: string };

interface Task {
  readonly name: string;
  readonly path: string;
}

const refusals = {
  waiting: "Another change is not stored yet. Save again once it is.",
  changed: "The draft changed meanwhile, so the description is not changed. Save it again.",
  deleted: "The draft deletes this task.yaml, so its description cannot be changed.",
} as const;

/** A description on one line, which is all the field holds. */
export const onOneLine = (description: string) => description.replaceAll(/\s*\n\s*/g, " ").trim();

/**
 * Write the description `typed` into the `task.yaml` of `task`, in the draft, as Published's files and the draft stand
 * now; nothing when nobody typed, since the file may hold another by now, which must not be taken back. It is refused
 * when the draft changed while the files were read, whose texts may then be of another commit; and beside a change still
 * to store, which could be to the same file and would replace this one.
 */
export async function saveDescription(task: Task, typed: string | undefined): Promise<Saved> {
  if (typed === undefined) {
    return { news: undefined };
  }
  const before = draftState();
  let published: string | undefined;
  try {
    published = (await api.readWorkspaceFiles({}, { via })).files[task.path + "/task.yaml"];
  } catch (error) {
    return { refusal: "The files could not be read: " + describe(error) };
  }
  const draft = draftState();
  if (draft.saving) {
    return { refusal: refusals.waiting };
  }
  return draft.version === before.version && draft.base === before.base
    ? writeDescription(task, draft, published, typed)
    : { refusal: refusals.changed };
}

async function writeDescription(
  { name, path }: Task,
  draft: DraftState,
  published: string | undefined,
  description: string,
): Promise<Saved> {
  const file = path + "/task.yaml";
  const current = draft.files.has(file) ? draft.files.get(file) : (published ?? "");
  if (typeof current !== "string") {
    return { refusal: refusals.deleted };
  }
  if (onOneLine(descriptionOf(current) ?? "") === description) {
    return { news: undefined };
  }
  const edited = setDescription(current, description);
  if ("refusal" in edited) {
    return edited;
  }
  const text = edited.text === published ? undefined : edited.text;
  const refusal = await store(file, text);
  if (refusal !== undefined) {
    return { refusal };
  }
  return { news: text === undefined ? asPublishedText(name) : changedText(name, draft.files.size === 0) };
}

/** Write `text`, none taking the file out of the draft; why the draft does not hold it so, or none when it does. */
async function store(file: string, text: string | undefined) {
  try {
    await writeFiles(new Map([[file, text]]));
  } catch (error) {
    return writeFailure(error);
  }
  // What was typed or reverted meanwhile is stored after this and replaces it.
  return draftState().files.get(file) === text ? undefined : refusals.changed;
}

/**
 * What a toast says of a field that is gone, if anything: that its text was not saved, when it was `unsaved` and the
 * page `moved` to another commit. Whoever cancels it or leaves the page knows.
 */
export const lostText = (task: string, { unsaved, moved }: { unsaved: boolean; moved: boolean }) =>
  unsaved && moved ? "The description of " + task + " was not saved." : undefined;

const asPublishedText = (task: string) => "The description of " + task + " is as published again.";

const changedText = (task: string, started: boolean) =>
  (started ? "Started a draft. " : "") +
  "Changed the description of " +
  task +
  " in the draft. It applies when you publish.";
