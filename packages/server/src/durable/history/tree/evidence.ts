import { isDeepStrictEqual } from "node:util";

import { pathPattern } from "../../path.js";

import type { CloseFact, InvocationFact, RetryFact, RunFact, TurnFact } from "./facts.js";
import { type Attempts, isUnbroken, takeAttempt } from "./usage.js";

const pathRule = new RegExp(pathPattern);

/** What the facts say of one invocation. */
export interface Span {
  readonly fact: InvocationFact;
  readonly caller: Span | undefined;
  /** Turns and calls in the order of their first facts. */
  readonly children: (Span | TurnFact)[];
  readonly turns: TurnFact[];
  readonly retries: RetryFact[];
  close?: CloseFact;
  hasContradiction: boolean;
}

export interface Evidence {
  readonly spans: Map<string, Span>;
  /** By the path of their invocation, also when nothing else is known of it. */
  readonly attempts: Map<string, Attempts>;
  /** The paths of details that came before their invocation or without it, and those that are no place in a run. */
  readonly strays: Set<string>;
}

/**
 * The first of two facts about the same thing stands, and one that differs is a contradiction. What is told of an
 * invocation before the invocation itself is not shown, but its usage counts, and the invocation is flagged.
 */
export function gatherEvidence(facts: readonly RunFact[]): Evidence {
  const evidence: Evidence = { spans: new Map(), attempts: new Map(), strays: new Set() };
  for (const fact of facts) {
    if (!pathRule.test(fact.path)) {
      evidence.strays.add(fact.path);
    } else if (fact.type === "invocation") {
      takeInvocation(evidence, fact);
    } else {
      takeDetail(evidence, fact);
    }
  }
  for (const [path, span] of evidence.spans) {
    const attempts = evidence.attempts.get(path);
    span.hasContradiction ||= attempts !== undefined && !isUnbroken(attempts);
  }
  return evidence;
}

function takeInvocation({ spans, strays }: Evidence, fact: InvocationFact) {
  const known = spans.get(fact.path);
  if (known) {
    known.hasContradiction ||= !isDeepStrictEqual(known.fact, fact);
    return;
  }
  const callerEnd = fact.path.lastIndexOf("/");
  const caller = spans.get(fact.path.slice(0, Math.max(callerEnd, 0)));
  // Only the root has no caller.
  const hasContradiction = (callerEnd !== -1 && !caller) || strays.has(fact.path);
  const span: Span = { fact, caller, children: [], turns: [], retries: [], hasContradiction };
  caller?.children.push(span);
  spans.set(fact.path, span);
}

function takeDetail(evidence: Evidence, fact: TurnFact | RetryFact | CloseFact) {
  const agrees = takeUsage(evidence, fact);
  const span = evidence.spans.get(fact.path);
  if (!span) {
    evidence.strays.add(fact.path);
    return;
  }
  const fits =
    fact.type === "turn" ? addTurn(span, fact) : fact.type === "retry" ? addRetry(span, fact) : close(span, fact);
  span.hasContradiction ||= !agrees || !fits;
}

function takeUsage({ attempts }: Evidence, fact: TurnFact | RetryFact | CloseFact) {
  const reports = fact.type === "close" ? (fact.attempts ?? []) : [fact];
  if (reports.length === 0) {
    return true;
  }
  const known = attempts.get(fact.path) ?? (new Map() as Attempts);
  attempts.set(fact.path, known);
  return reports.map(report => takeAttempt(known, report)).every(Boolean);
}

/** But for the usage, which is compared with every other report of the attempt. */
const isSame = <T extends TurnFact | RetryFact>(known: T, fact: T) =>
  isDeepStrictEqual({ ...known, usage: undefined }, { ...fact, usage: undefined });

function addTurn({ turns, children }: Span, turn: TurnFact) {
  const known = turns.find(({ attempt }) => attempt === turn.attempt);
  if (known) {
    return isSame(known, turn);
  }
  const last = turns.at(-1) ?? { index: -1, attempt: -1 };
  turns.push(turn);
  children.push(turn);
  // A turn that was tried again has the index of the one before.
  const isNext = turn.index === last.index || turn.index === last.index + 1;
  return isNext && turn.attempt > last.attempt;
}

function addRetry({ retries, turns }: Span, retry: RetryFact) {
  const known = retries.find(({ attempt }) => attempt === retry.attempt);
  if (known) {
    return isSame(known, retry);
  }
  retries.push(retry);
  // It leads to a request of its own, after one that failed.
  return retry.attempt > 0 && !turns.some(({ attempt }) => attempt === retry.attempt);
}

function close(span: Span, fact: CloseFact) {
  span.close ??= fact;
  return isDeepStrictEqual({ ...span.close, attempts: undefined }, { ...fact, attempts: undefined });
}
