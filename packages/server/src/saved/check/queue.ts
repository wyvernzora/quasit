import { randomUUID } from "node:crypto";
import { addAbortListener } from "node:events";

import { codes, QuasitError } from "@quasit/core";

import type { ObjectId } from "../identity/ids.js";

import type { TestContext } from "./context.js";

/** The tasks that a save asks feedback on, or `all` where which ones it affects is not known. */
export type SaveCoverage =
  | "all"
  /** `callers` are the direct callers of the changed tasks, by the links of the draft that the save makes. */
  | { readonly changed: readonly ObjectId[]; readonly callers: readonly ObjectId[] };

/** Quick feedback on a draft. A greater `draft` is a newer one. */
export interface SaveScope {
  readonly kind: "save";
  readonly draft: bigint;
  readonly coverage: SaveCoverage;
}

/** Everything that `root` reaches, for one test case where `caseId` is given. */
export interface TestedMembers {
  readonly kind: "test";
  readonly root: ObjectId;
  readonly caseId?: string;
}

/** The whole snapshot. */
export type ReviewScope = Readonly<Record<"kind", "review">>;

/** One exact test. Another that may do something else, or is given other answers, needs a check of its own. */
export interface TestScope extends TestedMembers {
  readonly test: TestContext;
}

export type ExplicitScope = TestScope | ReviewScope;

export interface CheckRequest<Scope = SaveScope | ExplicitScope> {
  readonly snapshotId: string;
  /** Everything else a verdict depends on: settings, permissions, credentials, contracts and checker versions. */
  readonly contextId: string;
  readonly scope: Scope;
}

/** One run of the worker. The coverage of a save includes that of earlier saves which no check has finished. */
export interface CheckExecution extends CheckRequest {
  readonly attemptId: string;
}

export type CheckOutcome<Result> =
  | { readonly status: "finished"; readonly execution: CheckExecution; readonly result: Result }
  | { readonly status: "unavailable"; readonly execution: CheckExecution; readonly cause: unknown }
  /**
   * No check of this save was started: a save of a newer draft, or of the same one with another selection, replaced it
   * while it waited, it arrived after a newer draft, or the queue was closed. The next save to start checks its tasks.
   */
  | { readonly status: "superseded" }
  /** Too many wait, or the queue is closed. */
  | { readonly status: "busy" };

export interface CheckQueueOptions<Result> {
  /**
   * It must end by a limit of its own, since one that never settles holds the queue. It must accept task IDs that the
   * snapshot no longer has, since a save can inherit them from an older draft.
   */
  readonly worker: (execution: CheckExecution) => Promise<Result>;
  /** The most tests and reviews that may wait, besides the one check that runs. */
  readonly explicitLimit: number;
}

interface Job<Result, Scope = SaveScope | ExplicitScope> {
  readonly key: string;
  readonly request: CheckRequest<Scope>;
  readonly completion: PromiseWithResolvers<CheckOutcome<Result>>;
}

interface Unchecked {
  readonly contextId: string;
  readonly coverage: SaveCoverage;
}

const sortedUnion = (...lists: (readonly ObjectId[])[]) => [...new Set(lists.flat())].sort();

function ownScope(scope: SaveScope | ExplicitScope): SaveScope | ExplicitScope {
  switch (scope.kind) {
    case "save": {
      const { draft, coverage } = scope;
      if (coverage === "all") {
        return { kind: "save", draft, coverage };
      }
      const changed = sortedUnion(coverage.changed);
      const callers = sortedUnion(coverage.callers);
      return { kind: "save", draft, coverage: { changed, callers } };
    }
    case "test": {
      const { root, caseId, test } = scope;
      const { permissions, fixtures } = test;
      return { kind: "test", root, ...(caseId !== undefined && { caseId }), test: { permissions, fixtures } };
    }
    case "review":
      return { kind: "review" };
  }
}

/** The request as it is now, in one form for equal requests, which its caller can no longer change. */
const ownRequest = ({ snapshotId, contextId, scope }: CheckRequest): CheckRequest => ({
  snapshotId,
  contextId,
  scope: ownScope(scope),
});

/** Equal for equal requests that `ownRequest` made, since it always writes their fields in the same order. */
const requestKey = (request: CheckRequest) =>
  JSON.stringify(request, (_, value: unknown) => (typeof value === "bigint" ? String(value) : value));

/** What is unchecked in one context says nothing certain about another, so two contexts together cover all tasks. */
export function combined(earlier: Unchecked | undefined, { contextId, coverage }: Unchecked): Unchecked {
  if (!earlier) {
    return { contextId, coverage };
  }
  if (earlier.contextId !== contextId || earlier.coverage === "all" || coverage === "all") {
    return { contextId, coverage: "all" };
  }
  const changed = sortedUnion(earlier.coverage.changed, coverage.changed);
  const callers = sortedUnion(earlier.coverage.callers, coverage.callers);
  return { contextId, coverage: { changed, callers } };
}

export const cancelled = () => new QuasitError(codes.cancelled, "The wait for the check was cancelled");

/** The completion, unless `signal` aborts before it, which rejects as `cancelled`. */
export async function untilAborted<T>(completion: Promise<T>, signal: AbortSignal) {
  // The completion may have settled already, and would win the race.
  if (signal.aborted) {
    throw cancelled();
  }
  const { promise: aborted, reject } = Promise.withResolvers<never>();
  const listener = addAbortListener(signal, () => {
    reject(cancelled());
  });
  try {
    return await Promise.race([completion, aborted]);
  } finally {
    listener[Symbol.dispose]();
  }
}

/**
 * Checks of saved snapshots, one at a time. A check belongs to no caller: once admitted it runs to its end, whoever
 * still waits. Only the newest save waits, while tests and reviews each wait their turn, and the two take turns.
 */
export class SavedCheckQueue<Result> {
  readonly #worker: CheckQueueOptions<Result>["worker"];
  readonly #explicitLimit: number;
  readonly #explicit: Job<Result, ExplicitScope>[] = [];
  #save: Job<Result, SaveScope> | undefined;
  #active: Job<Result> | undefined;
  #newestDraft: bigint | undefined;
  /** What replaced, late and failed saves asked for, until the next save starts. */
  #unchecked: Unchecked | undefined;
  #isClosed = false;

  constructor({ worker, explicitLimit }: CheckQueueOptions<Result>) {
    if (!Number.isSafeInteger(explicitLimit) || explicitLimit < 1) {
      throw new QuasitError(codes.invalid, "The limit of waiting checks must be a positive integer");
    }
    this.#worker = worker;
    this.#explicitLimit = explicitLimit;
  }

  /**
   * Ask for a check, or join the same one if it waits or runs. When `signal` aborts, this wait alone rejects as
   * `cancelled`.
   */
  request(request: CheckRequest, signal: AbortSignal): Promise<CheckOutcome<Result>> {
    return untilAborted(this.#admit(request), signal);
  }

  /** Start no other check, not even one that waits its turn. Resolves once the one that runs has come to its end. */
  async close() {
    this.#isClosed = true;
    if (this.#save) {
      this.#supersede(this.#save);
      this.#save = undefined;
    }
    for (const { completion } of this.#explicit.splice(0)) {
      completion.resolve({ status: "busy" });
    }
    await this.#active?.completion.promise;
  }

  #admit(asked: CheckRequest): Promise<CheckOutcome<Result>> {
    if (this.#isClosed) {
      return Promise.resolve({ status: "busy" });
    }
    const request = ownRequest(asked);
    const key = requestKey(request);
    const { scope, ...selection } = request;
    const same = [this.#active, this.#save, ...this.#explicit].find(job => job?.key === key);
    if (same) {
      return same.completion.promise;
    }
    const completion = Promise.withResolvers<CheckOutcome<Result>>();
    if (scope.kind === "save") {
      this.#admitSave({ key, request: { ...selection, scope }, completion });
    } else {
      this.#admitExplicit({ key, request: { ...selection, scope }, completion });
    }
    if (!this.#active) {
      this.#startNext("save");
    }
    return completion.promise;
  }

  #admitSave(job: Job<Result, SaveScope>) {
    const { draft } = job.request.scope;
    if (this.#newestDraft !== undefined && draft < this.#newestDraft) {
      this.#supersede(job);
      return;
    }
    this.#newestDraft = draft;
    if (this.#save) {
      this.#supersede(this.#save);
    }
    this.#save = job;
  }

  #supersede({ request, completion }: Job<Result, SaveScope>) {
    this.#leaveUnchecked(request.contextId, request.scope.coverage);
    completion.resolve({ status: "superseded" });
  }

  #leaveUnchecked(contextId: string, coverage: SaveCoverage) {
    this.#unchecked = combined(this.#unchecked, { contextId, coverage });
  }

  #admitExplicit(job: Job<Result, ExplicitScope>) {
    if (this.#explicit.length >= this.#explicitLimit) {
      job.completion.resolve({ status: "busy" });
      return;
    }
    this.#explicit.push(job);
  }

  /** Start what waits, a save only after a test or review where both do. */
  #startNext(previous: CheckExecution["scope"]["kind"]) {
    const explicitFirst = previous === "save" || !this.#save;
    const explicit = explicitFirst ? this.#explicit.shift() : undefined;
    if (explicit) {
      void this.#run(explicit, explicit.request);
    } else if (this.#save) {
      const save = this.#save;
      this.#save = undefined;
      void this.#run(save, this.#withUnchecked(save.request));
    }
  }

  #withUnchecked({ snapshotId, contextId, scope }: CheckRequest<SaveScope>): CheckRequest {
    const { coverage } = combined(this.#unchecked, { contextId, coverage: scope.coverage });
    this.#unchecked = undefined;
    return { snapshotId, contextId, scope: { ...scope, coverage } };
  }

  async #run(job: Job<Result>, request: CheckRequest) {
    this.#active = job;
    const execution = { ...request, attemptId: randomUUID() };
    const outcome = await this.#execute(execution);
    if (outcome.status === "unavailable" && request.scope.kind === "save") {
      this.#leaveUnchecked(request.contextId, request.scope.coverage);
    }
    this.#active = undefined;
    job.completion.resolve(outcome);
    this.#startNext(request.scope.kind);
  }

  async #execute(execution: CheckExecution): Promise<CheckOutcome<Result>> {
    try {
      return { status: "finished", execution, result: await this.#worker(execution) };
    } catch (cause) {
      return { status: "unavailable", execution, cause };
    }
  }
}
