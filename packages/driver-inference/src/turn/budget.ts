import { codes, QuasitError } from "@quasit/core";

import { type Limits } from "../driver/limits.js";
import type { Turn } from "../driver/runtime.js";

/**
 * Track one prompt across model requests, host tools and structured corrections.
 * The first failure determines the error returned after Pi finishes aborting.
 */
export function createBudget(limits: Limits, update: Turn["update"], abort: () => void) {
  let turns = 0,
    calls = 0,
    corrections = 0,
    bytes = 0;
  let failure: QuasitError | undefined;
  let streamed = 0;

  function fail(error: QuasitError) {
    failure ??= error;
    abort();
  }

  function checkFailure() {
    if (failure) throw failure;
  }

  function correct(reason: "missing" | "validation" | "batch") {
    if (++corrections > limits.maxCorrections)
      fail(new QuasitError(codes.structured, "Structured correction budget exhausted"));
    else update({ type: "retry", reason });
  }

  function count(content: string) {
    bytes += Buffer.byteLength(content);
    if (bytes > limits.maxOutputBytes) fail(new QuasitError(codes.limit, "Output limit exceeded"));
  }

  /** Check that another conversational turn is possible before spending resources on a summary. */
  function requireTurn() {
    if (turns >= limits.maxTurns) fail(new QuasitError(codes.limit, "Model turn limit exceeded"));
    checkFailure();
  }

  function beginRequest() {
    requireTurn();
    turns++;
  }

  /** Check provisional byte usage while the model streams. The final message replaces this estimate. */
  function stream(delta: string) {
    streamed += Buffer.byteLength(delta);
    if (streamed + bytes > limits.maxOutputBytes) fail(new QuasitError(codes.limit, "Output limit exceeded"));
    return !failure;
  }

  /** Check the whole batch before dispatch. Only byte-bounded messages may enter history. */
  function endMessage(content: string, toolCount: number) {
    count(content);
    streamed = 0;
    calls += toolCount;
    if (calls > limits.maxToolCalls) fail(new QuasitError(codes.limit, "Tool call limit exceeded"));
    return bytes <= limits.maxOutputBytes;
  }
  return {
    fail,
    checkFailure,
    correct,
    count,
    requireTurn,
    beginRequest,
    stream,
    endMessage,
    get failure() {
      return failure;
    },
  };
}

export type Budget = ReturnType<typeof createBudget>;
