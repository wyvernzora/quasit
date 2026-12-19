import { codes, QuasitError, type Limits } from "@quasit/protocol";

import type { Turn } from "./runtime.js";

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

  function requireTurn() {
    if (turns >= limits.maxTurns) fail(new QuasitError(codes.limit, "Model turn limit exceeded"));
    checkFailure();
  }

  function beginRequest() {
    requireTurn();
    turns++;
  }

  function stream(delta: string) {
    streamed += Buffer.byteLength(delta);
    if (streamed + bytes > limits.maxOutputBytes) fail(new QuasitError(codes.limit, "Output limit exceeded"));
    return !failure;
  }

  function endMessage(content: string, toolCount: number) {
    count(content);
    streamed = 0;
    calls += toolCount;
    if (calls > limits.maxToolCalls) fail(new QuasitError(codes.limit, "Tool call limit exceeded"));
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
