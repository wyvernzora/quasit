import type { CloseFact, InvocationFact, RetryFact, RunFact, TurnFact } from "./facts.js";
import { type Attempts, takeAttempt } from "./usage.js";

/** What the facts say of one invocation. */
export interface Span {
  readonly fact: InvocationFact;
  readonly caller: Span | undefined;
  /** Turns and calls in their order. */
  readonly children: (Span | TurnFact)[];
  readonly retries: RetryFact[];
  readonly attempts: Attempts;
  close?: CloseFact;
  hasContradiction: boolean;
}

/**
 * The invocations by their paths. The facts are of steps that were checked to be those of one run, so that of a caller
 * comes before all of its calls, and that of an invocation before all else that is told of it.
 */
export function gatherSpans(facts: readonly RunFact[]): ReadonlyMap<string, Span> {
  const spans = new Map<string, Span>();
  for (const fact of facts) {
    const span = spans.get(fact.path);
    if (fact.type === "invocation") {
      takeInvocation(spans, fact);
    } else if (span) {
      takeDetail(span, fact);
    }
  }
  return spans;
}

function takeInvocation(spans: Map<string, Span>, fact: InvocationFact) {
  // Only the root has no caller.
  const caller = spans.get(fact.path.slice(0, Math.max(fact.path.lastIndexOf("/"), 0)));
  const span: Span = { fact, caller, children: [], retries: [], attempts: new Map(), hasContradiction: false };
  caller?.children.push(span);
  spans.set(fact.path, span);
}

function takeDetail(span: Span, fact: TurnFact | RetryFact | CloseFact) {
  if (fact.type === "close") {
    span.close = fact;
    return;
  }
  const agrees = takeAttempt(span.attempts, fact);
  span.hasContradiction ||= !agrees;
  if (fact.type === "turn") {
    span.children.push(fact);
  } else {
    span.retries.push(fact);
  }
}
