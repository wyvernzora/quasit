import type { PostgresStores } from "../../../store/open/postgres.js";
import type { Queryable } from "../../../store/queryable.js";
import type { Claim } from "../../../store/saved/products/attempts.js";
import {
  authoredBytes,
  authoredSize,
  type PreparedMember,
  type SelectedMember,
  selectedMembers,
  type StoredMember,
} from "../../../store/saved/products/members.js";
import type { ObjectId } from "../../identity/ids.js";
import { fitsRecord, lowered, type PreparationLimits } from "../limits.js";
import { type PreparationOutcome, unavailable, type UnavailableReason } from "../outcome.js";
import { preparationAbis } from "../product.js";
import { contentOf, type OutcomeContent, type OutcomeFacts, readDiagnostic } from "../stored-outcome.js";
import type { TaskPreparer } from "../worker/preparer.js";

import {
  claimMember,
  explainMissing,
  failClaim,
  finishClaim,
  reopenMember,
  returnClaim,
  type TaskResult,
} from "./decisions.js";

export interface CoordinatorOptions {
  readonly decide: PostgresStores["decide"];
  /** Reads of the same primary that wait for no decision. */
  readonly reads: Queryable;
  /** `prepare` of the one `TaskPreparer` of the server. */
  readonly prepare: TaskPreparer["prepare"];
  /** A longer record is not read. */
  readonly limits?: Partial<Pick<PreparationLimits, "recordBytes">>;
  /** What a task of each driver is prepared for. */
  readonly abis?: Readonly<Record<string, string>>;
}

export interface TaskSelection {
  readonly snapshotId: string;
  readonly tasks: readonly ObjectId[] | "all";
}

export interface MemberResult extends Pick<SelectedMember, "taskId" | "versionId"> {
  readonly result: TaskResult;
}

export type SelectionResult =
  | {
      readonly state: "selected";
      readonly members: readonly MemberResult[];
      /** Asked for, and not in the snapshot. A save can ask for a task that was removed since. */
      readonly missing: readonly ObjectId[];
    }
  /** There is no such snapshot any more. */
  | { readonly state: "stale" };

/**
 * Whether trying again can help, so that the failure counts. The others last until a limit or an ABI changes, which the
 * next one who asks then finds, or say that nothing was tried.
 */
const isTransient: Readonly<Record<UnavailableReason, boolean>> = {
  unsupported_abi: false,
  record_too_large: false,
  closed: false,
  failed: true,
  timeout: true,
  out_of_memory: true,
  exited: true,
  malformed_answer: true,
};

/** Nothing if the outcome cannot be read back, for which its author is not to blame. */
function verified(outcome: Parameters<typeof contentOf>[0], member: PreparedMember) {
  try {
    return contentOf(outcome, member);
  } catch {
    return undefined;
  }
}

/** What a stored outcome says, the same right after it was stored as ever after. Throws for one that cannot be read. */
function resultOf({ productDigest, diagnostic }: OutcomeFacts, { taskId }: PreparedMember): TaskResult {
  if (productDigest !== null) {
    return { state: "prepared", digest: productDigest };
  }
  return { state: "refused", diagnostic: readDiagnostic(diagnostic, taskId) };
}

/**
 * Has selected task versions prepared, each once for its ABI, and keeps what comes of them. An attempt claims its
 * version first. Only while that claim holds, by the database's clock, can it be retired or released, and an outcome is
 * stored in the transaction that retires it, so an attempt that comes back late changes nothing. Nothing here tries
 * again by itself or waits: whoever schedules the work asks again.
 *
 * Whatever a decision or a read rejects with comes out as it is. An attempt that was under way then counts as a failure
 * once its claim runs out. After an `UnknownCommitError` the lock is lost, and whoever holds it next asks again.
 */
export class PreparationCoordinator {
  readonly #options: CoordinatorOptions;
  readonly #limits: PreparationLimits;
  readonly #abis: ReadonlyMap<string, string>;

  constructor(options: CoordinatorOptions) {
    this.#options = options;
    this.#limits = lowered(options.limits ?? {});
    this.#abis = new Map(Object.entries(options.abis ?? preparationAbis));
  }

  /** Go by this snapshot alone, whatever the draft is by now. One version after the other, each on its own. */
  async prepare({ snapshotId, tasks }: TaskSelection): Promise<SelectionResult> {
    const stored = await selectedMembers(this.#options.reads, snapshotId, tasks);
    if (!stored) {
      return { state: "stale" };
    }
    const members: MemberResult[] = [];
    for (const { taskId, versionId, ...rest } of stored) {
      const result = await this.#prepareMember({ taskId, versionId, ...rest });
      members.push({ taskId, versionId, result });
    }
    const present = new Set(stored.map(({ taskId }) => taskId));
    return { state: "selected", members, missing: tasks === "all" ? [] : tasks.filter(id => !present.has(id)) };
  }

  /** Let a selected version whose attempts are used up be tried anew. Answers whether they were. */
  async allowAgain(snapshotId: string, taskId: ObjectId): Promise<boolean> {
    const [stored] = (await selectedMembers(this.#options.reads, snapshotId, [taskId])) ?? [];
    const member = stored && this.#withAbi(stored);
    return member ? this.#options.decide(({ db }) => reopenMember(db, member)) : false;
  }

  /** Nothing for a version that is gone or has no driver of this server. */
  #withAbi({ driver, authoredDigest, ...member }: StoredMember): PreparedMember | undefined {
    if (driver === null || authoredDigest === null) {
      return undefined;
    }
    const abi = this.#abis.get(driver);
    return abi === undefined ? undefined : { ...member, driver, authoredDigest, abi };
  }

  async #prepareMember(stored: StoredMember): Promise<TaskResult> {
    const member = this.#withAbi(stored);
    if (!member) {
      return { state: "damaged" };
    }
    const claimed = await this.#options.decide(({ db }) => claimMember(db, member));
    if (claimed.state === "stored") {
      return resultOf(claimed, member);
    }
    if (claimed.state !== "claimed") {
      return claimed;
    }
    const outcome = await this.#run(member);
    return outcome ? this.#settle(member, claimed, outcome) : this.#explainMissing(member);
  }

  /** Read the version and have it prepared, in no transaction. Nothing if the version is gone. */
  async #run(member: PreparedMember): Promise<Awaited<ReturnType<TaskPreparer["prepare"]>> | undefined> {
    const { reads, prepare } = this.#options;
    const { versionId } = member;
    const bytes = await authoredSize(reads, versionId);
    if (bytes !== undefined && !fitsRecord(bytes, this.#limits)) {
      return unavailable("record_too_large");
    }
    const authored = await authoredBytes(reads, versionId);
    return authored && prepare({ ...member, authored });
  }

  async #settle(
    member: PreparedMember,
    claim: Claim,
    outcome: PreparationOutcome | { readonly state: "busy" },
  ): Promise<TaskResult> {
    switch (outcome.state) {
      case "prepared":
      case "refused": {
        const content = verified(outcome, member);
        return content ? this.#store(member, claim, content) : this.#fail(member, claim, "malformed_answer");
      }
      case "unavailable":
        if (isTransient[outcome.reason]) {
          return this.#fail(member, claim, outcome.reason);
        }
        return this.#giveBack(member, claim, { ...outcome, isExhausted: false });
      default:
        return this.#giveBack(member, claim, outcome);
    }
  }

  async #store(member: PreparedMember, claim: Claim, content: OutcomeContent): Promise<TaskResult> {
    const state = await this.#options.decide(({ db }) => finishClaim(db, member, claim, content));
    return state === "stored" ? resultOf(content, member) : { state };
  }

  #fail(member: PreparedMember, claim: Claim, reason: UnavailableReason) {
    return this.#options.decide(({ db }) => failClaim(db, member, claim, reason));
  }

  async #giveBack(member: PreparedMember, claim: Claim, result: TaskResult): Promise<TaskResult> {
    const held = await this.#options.decide(({ db }) => returnClaim(db, member, claim));
    return held ? result : { state: "stale" };
  }

  #explainMissing(member: PreparedMember) {
    return this.#options.decide(({ db }) => explainMissing(db, member));
  }
}
