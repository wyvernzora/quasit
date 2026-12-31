import { codes, QuasitError } from "@quasit/core";

import type { ObjectId, VersionId } from "../identity/ids.js";

import { type CaseFields, decodeCase, decodeTask, type TaskFields } from "./authored.js";
import type { SavedCase, SavedMembers, SavedTask } from "./membership.js";
import type { Observed } from "./observed.js";

/** The draft while edits are applied to it: what is as it was saved, and the fields of what is not. */
export class ProposedDraft {
  readonly tasks = new Map<ObjectId, SavedTask | TaskFields>();
  readonly cases = new Map<string, SavedCase | CaseFields>();
  /** The members of which an edit wrote the options or the input. */
  readonly withNewJson = new Set<string>();
  readonly #authored: Observed["authored"];

  constructor({ draft, authored }: Observed) {
    this.#authored = authored;
    this.replaceAll(draft);
  }

  replaceAll({ tasks, cases }: SavedMembers) {
    this.tasks.clear();
    this.cases.clear();
    tasks.forEach(task => this.tasks.set(task.id, task));
    cases.forEach(one => this.cases.set(one.id, one));
  }

  editTask(id: ObjectId, change: (fields: TaskFields) => Partial<TaskFields>) {
    const task = present(this.tasks.get(id));
    const fields = "version" in task ? decodeTask(this.#bytesOf(task.version)) : task;
    const edited = { ...fields, ...change(fields) };
    this.tasks.set(id, edited);
    return edited;
  }

  editCase(id: string, change: (fields: CaseFields) => Partial<CaseFields>) {
    const one = present(this.cases.get(id));
    const fields = "version" in one ? decodeCase(this.#bytesOf(one.version)) : one;
    const edited = { ...fields, ...change(fields) };
    this.cases.set(id, edited);
    return edited;
  }

  #bytesOf(version: VersionId) {
    return present(this.#authored.get(version));
  }
}

/** For what is there unless the caller of the preparation left it out. */
export function present<Value>(value: Value | undefined): Value {
  if (value === undefined) {
    throw new QuasitError(codes.internal, "A save is prepared without all that it needs");
  }
  return value;
}
