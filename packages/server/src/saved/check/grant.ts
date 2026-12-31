import { codes, QuasitError } from "@quasit/core";

import type { ObjectId } from "../identity/ids.js";

import type { SaveScope } from "./queue.js";
import type { CheckSubject, SubjectTask } from "./subject.js";

/** Whether this actor may see everything that the subject selects, as the server finds it now. */
export type MayCheck = (actor: string, subject: CheckSubject) => Promise<boolean>;

/**
 * What a check may read the bytes of. There are two ways to one, and nothing else is taken for it: someone who was
 * found to be allowed to, or the server itself for a save that it has stored.
 */
export class CheckGrant {
  /** The caller's own, which it does not change. */
  readonly #subject: CheckSubject;

  private constructor(subject: CheckSubject) {
    this.#subject = subject;
  }

  /** What was granted. Not every caller is held to the types, so whatever is no grant is refused. */
  static subjectOf(grant: CheckGrant) {
    if (!(#subject in grant)) {
      throw new QuasitError(codes.internal, "A check was not granted");
    }
    return grant.#subject;
  }

  get subject() {
    return this.#subject;
  }

  /** The grant to check the same selection once `storedCalls` has read what its tasks call. */
  withCalls(calls: ReadonlyMap<ObjectId, SubjectTask["calls"]>) {
    const tasks = this.#subject.tasks.map(task => ({ ...task, calls: calls.get(task.id) ?? null }));
    return new CheckGrant({ ...this.#subject, tasks });
  }

  /**
   * For a test or a review that `actor` asked for. Nothing unless `mayCheck` answers true. What the tasks call is not
   * known yet, as to read it takes a grant.
   */
  static async forActor(subject: CheckSubject, actor: string, mayCheck: MayCheck) {
    return (await mayCheck(actor, subject)) ? new CheckGrant(subject) : undefined;
  }

  /** For the check that a stored save waits for. `subject` is made of what is stored of it, and not of a request. */
  static forStoredSave(subject: CheckSubject & { readonly scope: SaveScope }) {
    return new CheckGrant(subject);
  }
}
