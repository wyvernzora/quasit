import type { TaskLimits } from "../task/manifest.js";
import { codes, QuasitError } from "../errors.js";
import type { JsonObject } from "../json.js";
import type { TokenUsage } from "../token-usage.js";

import { limitsFor } from "./limits.js";
import { type Counting, Deadline } from "./deadline.js";

type Meter = "maxBytes" | "maxModelRequests" | "maxTokens" | "maxToolCalls";

/** Each subtree can tighten its own limits. Reservations debit every ancestor synchronously. */
export class RunBudget {
  readonly deadline: Deadline<JsonObject>;
  readonly #accounts: RunBudget[];
  readonly #ceiling: number;
  #left: TaskLimits;

  constructor(limits: TaskLimits, signal: AbortSignal, parent?: RunBudget, counting?: Counting) {
    this.#left = { ...limits };
    this.deadline = new Deadline(limits.timeoutMs, parent?.deadline ?? signal, counting);
    this.#accounts = [...(parent ? parent.#accounts : []), this];
    this.#ceiling = parent ? parent.#ceiling : limits.maxConcurrency;
  }

  /** Calls this invocation may have in flight at once. */
  get maxConcurrency() {
    return this.#left.maxConcurrency;
  }

  tighten(limits?: Partial<TaskLimits>) {
    this.#left = limitsFor(limits, this.#left);
    this.deadline.tighten(this.#left.timeoutMs);
  }

  remaining() {
    const left = { ...this.#left };
    for (const account of this.#accounts) {
      account.deadline.check();
      left.timeoutMs = Math.min(left.timeoutMs, account.deadline.remaining());
      for (const key of ["maxBytes", "maxToolCalls", "maxTokens", "maxModelRequests"] as const) {
        left[key] = Math.min(left[key], account.#left[key]);
      }
    }
    return left;
  }

  /**
   * `charged` is the call's input, already charged to every ancestor. The child's own account is charged it too. A
   * timeout of zero refuses the child, also if its time were to begin later.
   */
  child(limits?: Partial<TaskLimits>, charged = 0, counting?: Counting) {
    const left = this.remaining();
    left.maxDepth--;
    // Concurrency bounds one invocation's own calls. Only the engine's ceiling caps a child's manifest.
    left.maxConcurrency = this.#ceiling;
    left.maxBytes += charged;
    const own = limitsFor(limits, left);
    // Refuse before the child's deadline exists, so a refused call leaves no timer behind.
    if (charged > own.maxBytes) {
      throw new QuasitError(codes.limit, "Exceeded maxBytes");
    }
    const scope = new RunBudget(own, this.deadline.signal, this, counting);
    scope.#left.maxBytes -= charged;
    scope.deadline.check();
    return scope;
  }

  reserveCall() {
    const left = this.remaining();
    if (!left.maxDepth) {
      throw new QuasitError(codes.limit, "Call depth exhausted");
    }
    // A call with no slot to wait for could only wait until the deadline.
    if (!left.maxConcurrency) {
      throw new QuasitError(codes.limit, "Concurrent calls not allowed");
    }
    if (!left.maxToolCalls) {
      throw new QuasitError(codes.limit, "Tool call budget exhausted");
    }
    this.charge("maxToolCalls", 1);
  }

  /** `onDebit` hears the amount right before the accounts are debited, and nothing when a deadline refuses that. */
  charge(key: Meter, amount: number, onDebit?: (amount: number) => void) {
    // Usage is retrospective. Debit it even when the report itself detects expiry.
    if (key !== "maxTokens") {
      for (const account of this.#accounts) {
        account.deadline.check();
      }
    }
    if (!Number.isSafeInteger(amount) || amount < 0) {
      this.deadline.exhaust(key);
      this.deadline.check();
    }
    onDebit?.(amount);
    this.debit(key, amount);
    this.deadline.check();
  }

  /**
   * Take the amount from this account and every one above it, whatever their clocks say, and end those that lack it.
   * Answers whether all had it.
   */
  debit(key: Meter, amount: number) {
    let hadRoom = true;
    for (const account of this.#accounts) {
      if (amount > account.#left[key]) {
        hadRoom = false;
        account.deadline.exhaust(key);
      }
      account.#left[key] -= amount;
    }
    return hadRoom;
  }

  reserveModelRequest() {
    this.deadline.check();
    for (const account of this.#accounts) {
      if (!account.#left.maxModelRequests) {
        account.deadline.exhaust("maxModelRequests");
      }
      if (!account.#left.maxTokens) {
        account.deadline.exhaust("maxTokens");
      }
    }
    this.charge("maxModelRequests", 1);
  }

  usage(usage: TokenUsage) {
    const { totalTokens, input, output, cacheRead, cacheWrite, cacheWrite1h, reasoning, imageOutput } = usage;
    const generated = Math.max(output ?? 0, (reasoning ?? 0) + (imageOutput ?? 0));
    const known = (input ?? 0) + generated + (cacheRead ?? 0) + Math.max(cacheWrite ?? 0, cacheWrite1h ?? 0);
    const tokens = Math.max(totalTokens ?? 0, known);
    // A cancelled provider can still report its last attempt before it settles.
    // Charge the deepest live ancestor, without reviving the stopped execution.
    const live = this.#accounts.findLast(account => !account.deadline.signal.aborted);
    live?.charge("maxTokens", tokens);
  }
}
