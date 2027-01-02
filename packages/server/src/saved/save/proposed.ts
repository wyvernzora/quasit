import { codes, QuasitError } from "@quasit/core";

import { memberKey } from "../commands/parse.js";
import type { ObjectId, VersionId } from "../identity/ids.js";
import type { TaskLabel } from "../labels/labels.js";

import { type CaseFields, decodeCase, decodeTask, type TaskFields } from "./authored.js";
import type { SavedCase, SavedMembers, SavedTask } from "./membership.js";
import type { Observed } from "./observed.js";

/** The draft while edits are applied to it: what is as it was saved, and the fields of what is not. */
export class ProposedDraft {
  readonly tasks = new Map<ObjectId, SavedTask | TaskFields>();
  readonly cases = new Map<string, SavedCase | CaseFields>();
  /** Of Live as well, which has the same. */
  readonly labels: { readonly sets: Map<string, string | null>; readonly tasks: Map<string, TaskLabel> };
  readonly #written = new Map<ReturnType<typeof memberKey>, ReadonlySet<string>>();
  readonly #authored: Observed["authored"];

  constructor({ draft, authored, labels }: Observed) {
    this.#authored = authored;
    this.labels = { sets: new Map(labels.sets), tasks: new Map(labels.tasks) };
    this.replaceAll(draft);
  }

  replaceAll({ tasks, cases }: SavedMembers) {
    this.tasks.clear();
    this.cases.clear();
    tasks.forEach(task => this.tasks.set(task.id, task));
    cases.forEach(one => this.cases.set(one.id, one));
  }

  /** The tasks of the draft and of Live, which people tell apart by their names. */
  taskIdsWith(live: SavedMembers): ReadonlySet<string> {
    return new Set([...this.tasks.keys(), ...live.tasks.map(({ id }) => id)]);
  }

  createTask(id: ObjectId, fields: TaskFields) {
    this.tasks.set(id, fields);
    this.#write({ taskId: id }, fields);
    return fields;
  }

  createCase(id: string, fields: CaseFields) {
    this.cases.set(id, fields);
    this.#write({ caseId: id }, fields);
    return fields;
  }

  editTask(id: ObjectId, change: (fields: TaskFields) => Partial<TaskFields>) {
    const task = present(this.tasks.get(id));
    const fields = "version" in task ? decodeTask(this.#bytesOf(task.version)) : task;
    const changes = change(fields);
    const edited = { ...fields, ...changes };
    this.tasks.set(id, edited);
    this.#write({ taskId: id }, changes);
    return edited;
  }

  editCase(id: string, change: (fields: CaseFields) => Partial<CaseFields>) {
    const one = present(this.cases.get(id));
    const fields = "version" in one ? decodeCase(this.#bytesOf(one.version)) : one;
    const changes = change(fields);
    const edited = { ...fields, ...changes };
    this.cases.set(id, edited);
    this.#write({ caseId: id }, changes);
    return edited;
  }

  /** The fields that the edits gave a member, also where one has the text that it had. */
  writtenIn(member: Parameters<typeof memberKey>[0]): ReadonlySet<string> {
    return this.#written.get(memberKey(member)) ?? new Set();
  }

  #write(member: Parameters<typeof memberKey>[0], fields: object) {
    this.#written.set(memberKey(member), new Set([...this.writtenIn(member), ...Object.keys(fields)]));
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
