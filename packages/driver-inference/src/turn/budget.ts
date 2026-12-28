import { codes, QuasitError } from "@quasit/core";

import { type Limits } from "../driver/limits.js";
import type { Turn } from "../driver/runtime.js";

/** The first failure determines the error returned after Pi finishes aborting. */
export class Budget {
  readonly #limits: Limits;
  readonly #update: Turn["update"];
  readonly #abort: () => void;
  #turns = 0;
  #calls = 0;
  #corrections = 0;
  #bytes = 0;
  #streamed = 0;
  #failure: QuasitError | undefined;

  constructor(limits: Limits, update: Turn["update"], abort: () => void) {
    this.#limits = limits;
    this.#update = update;
    this.#abort = abort;
  }

  get failure() {
    return this.#failure;
  }

  fail(error: QuasitError) {
    this.#failure ??= error;
    this.#abort();
  }

  checkFailure() {
    if (this.#failure) {
      throw this.#failure;
    }
  }

  correct(reason: "missing" | "validation" | "batch") {
    if (++this.#corrections > this.#limits.maxCorrections) {
      this.fail(new QuasitError(codes.structured, "Structured correction budget exhausted"));
    } else {
      this.#update({ type: "retry", reason });
    }
  }

  count(content: string) {
    this.#bytes += Buffer.byteLength(content);
    if (this.#bytes > this.#limits.maxOutputBytes) {
      this.fail(new QuasitError(codes.limit, "Output limit exceeded"));
    }
  }

  /** Check that another conversational turn is possible before spending resources on a summary. */
  requireTurn() {
    if (this.#turns >= this.#limits.maxTurns) {
      this.fail(new QuasitError(codes.limit, "Model turn limit exceeded"));
    }
    this.checkFailure();
  }

  beginRequest() {
    this.requireTurn();
    this.#turns++;
  }

  /** A provisional count while the model streams. The final message replaces this estimate. */
  stream(delta: string) {
    this.#streamed += Buffer.byteLength(delta);
    if (this.#streamed + this.#bytes > this.#limits.maxOutputBytes) {
      this.fail(new QuasitError(codes.limit, "Output limit exceeded"));
    }
    return !this.#failure;
  }

  /** Check the whole batch before dispatch. Only byte-bounded messages may enter history. */
  endMessage(content: string, toolCount: number) {
    this.count(content);
    this.#streamed = 0;
    this.#calls += toolCount;
    if (this.#calls > this.#limits.maxToolCalls) {
      this.fail(new QuasitError(codes.limit, "Tool call limit exceeded"));
    }
    return this.#bytes <= this.#limits.maxOutputBytes;
  }
}

export function createBudget(limits: Limits, update: Turn["update"], abort: () => void) {
  return new Budget(limits, update, abort);
}
