import type { Refusal } from "../../saved/admit/refusal.js";
import type { FailureKey } from "../../store/notices/events.js";
import { type PendingFailure, pendingFailures } from "../../store/notices/pending.js";
import type { LogEntry } from "../../triggers/run.js";

import { type Decided, decideNotice, type Deciding } from "./decide.js";
import { pageSize, throughPages } from "./pages.js";
import type { Trying } from "./trying.js";

/** A failure that nobody can be told of until an operator has repaired this. */
export interface BlockedFailure extends FailureKey {
  readonly blockers: readonly Refusal[];
}

const keyText = ({ kind, subject, episode }: FailureKey) => JSON.stringify([kind, subject, episode]);

const idNames: Partial<Record<FailureKey["kind"], string>> = { run: "runId", connection: "connectionId" };

/** What the log says of a failure: the ID of what failed, and what is told of it. */
const namesOf = ({ kind, subject, reason, task, workflowId }: PendingFailure): LogEntry => ({
  kind,
  ...(workflowId !== null && { workflowId }),
  [idNames[kind] ?? "workflowId"]: subject,
  ...(task !== null && { task }),
  reason,
});

/**
 * Those of one notice alone, which only another activation changes. Every other is the same for all failures under what
 * is live, or passes by itself, as `changed` and `closed` do.
 */
const ownCodes = ["notice_mismatch", "input_refused", "unrecordable"];

const isOwn = (blockers: readonly Refusal[]) => blockers.some(({ code }) => ownCodes.includes(code));

type Pending = Extract<Decided, { state: "pending" }>;

/** Whether no other failure can be told of either. Without blockers, what is live kept changing. */
const isShared = (decided: Decided | undefined): decided is Pending =>
  decided?.state === "pending" && decided.blockers.length > 0 && !isOwn(decided.blockers);

export interface DecidingAll extends Deciding {
  readonly log: (entry: LogEntry) => void;
}

interface Pass {
  /** Whether something else is live than at the last pass that decided what waits. */
  readonly isOther: boolean;
  /** Whether what waits is to be decided again though nothing else is live. */
  readonly isDue: boolean;
  readonly stopping: AbortSignal;
}

/** Decides the failures that nothing is decided of, and knows which of them could not be. */
export class PendingNotices {
  /** What waits for something else to become live, or for its time. Without blockers, its decision failed. */
  readonly #waiting = new Map<string, BlockedFailure | undefined>();
  readonly #deciding: DecidingAll;
  readonly #trying: Trying;

  constructor(deciding: DecidingAll, trying: Trying) {
    this.#deciding = deciding;
    this.#trying = trying;
  }

  blocked(): readonly BlockedFailure[] {
    return [...this.#waiting.values()].filter(failure => failure !== undefined);
  }

  /**
   * Go through all that is pending, but for what waits unless something else is live or its time has come, until one is
   * found that is blocked by what blocks them all, which answers for those after it. One that stays pending holds up
   * none after it. Answers whether it came to the end.
   */
  async decideAll(pass: Pass) {
    const unmet = new Set(this.#waiting.keys());
    let shared: Pending | undefined;
    const isThrough = await throughPages<PendingFailure>({
      stopping: pass.stopping,
      read: after =>
        this.#trying({ msg: "failures not read" }, () =>
          pendingFailures(this.#deciding.reads, { limit: pageSize, ...(after && { after }) }),
        ),
      work: async failure => {
        const hasWaited = unmet.delete(keyText(failure));
        if (hasWaited && !this.#isNext(failure, pass)) {
          return;
        }
        const decided = shared ?? (await this.#decide(failure));
        this.#note(failure, decided);
        shared = isShared(decided) ? decided : shared;
      },
    });
    // Somebody else can have decided one meanwhile.
    for (const key of isThrough ? unmet : []) {
      this.#waiting.delete(key);
    }
    return isThrough;
  }

  /** Whether the wait of this failure is over. */
  #isNext(failure: PendingFailure, { isOther, isDue }: Pass) {
    return isOther || (isDue && !isOwn(this.#waiting.get(keyText(failure))?.blockers ?? []));
  }

  #decide(failure: PendingFailure) {
    const what = { msg: "failure not decided", ...namesOf(failure) };
    return this.#trying(what, () => decideNotice(this.#deciding, failure));
  }

  #note(failure: PendingFailure, decided: Decided | undefined) {
    const { log } = this.#deciding;
    const { kind, subject, episode } = failure;
    const key = keyText(failure);
    const waiting = this.#waiting.get(key);
    if (!decided) {
      this.#waiting.set(key, undefined);
      return;
    }
    if (decided.state !== "pending") {
      this.#waiting.delete(key);
      if (decided.state === "decided") {
        log({ level: "info", msg: "failure decided", ...namesOf(failure), ...decisionLine(decided.decision) });
      }
      return;
    }
    const { blockers } = decided;
    // Without any, another activation has it decided again.
    if (blockers.length > 0) {
      if (!waiting) {
        const codes = [...new Set(blockers.map(({ code }) => code))].join(", ");
        log({ level: "warn", msg: "failure not told yet", ...namesOf(failure), blockers: codes });
      }
      this.#waiting.set(key, { kind, subject, episode, blockers });
    }
  }
}

function decisionLine(decision: Extract<Decided, { state: "decided" }>["decision"]): LogEntry {
  const { disposition } = decision;
  return {
    disposition,
    ...(disposition === "suppressed" && { suppression: decision.suppression }),
    ...(disposition === "admitted" && { notificationRunId: decision.runId }),
  };
}
