import { rootPath } from "../../interruption/tree.js";

import { type Evidence, gatherEvidence, type Span } from "./evidence.js";
import type { Restricted, RootSummary, RunFact, TurnFact } from "./facts.js";
import type { Disclosed, Disclosure, InvocationNode, RunTree, TurnNode } from "./nodes.js";
import { totalUsage } from "./usage.js";

interface View {
  readonly evidence: Evidence;
  readonly disclosure: Disclosure;
  readonly isRunning: boolean;
}

/** The tree of one run as far as the facts show it. It says where they fall short and fills in nothing. */
export function buildRunTree(run: RootSummary, facts: readonly RunFact[], disclosure: Disclosure): RunTree {
  const evidence = gatherEvidence(facts);
  const isRunning = run.status === "running";
  const spans = [...evidence.spans.values()];
  const incomplete =
    isAtOdds(run, evidence) || evidence.strays.size > 0 || spans.some(span => isIncomplete(span, isRunning));
  const usage = totalUsage([...evidence.attempts.values()], !isRunning && !incomplete);
  const view = { evidence, disclosure, isRunning };
  return {
    ...rootSummary(run),
    ...(incomplete && { incomplete }),
    ...(usage && { usage }),
    calls: spans.filter(span => !span.caller).map(span => invocationNode(span, view)),
  };
}

/** Whether the status of the run cannot be right with what is known of its root. */
function isAtOdds({ status }: RootSummary, { spans }: Evidence) {
  if (spans.size === 0) {
    // A run can fail before its root is called, but not succeed. Of an interrupted one nobody knows.
    return status === "succeeded" || status === "interrupted";
  }
  const end = spans.get(rootPath)?.close;
  return status === "succeeded" && end !== undefined && end.status !== "succeeded";
}

/** A caller can hand over more than a summary, and none of the rest is checked against the disclosure. */
function rootSummary(run: RootSummary): RootSummary {
  const { runId, task, startedAt, status, endedAt, error, commit, test, overlayDigest } = run;
  const { workflow, origin, failedRun } = run;
  return {
    runId,
    task,
    startedAt,
    status,
    ...(endedAt !== undefined && { endedAt }),
    ...(error !== undefined && { error }),
    ...(commit !== undefined && { commit }),
    ...(test && { test }),
    ...(overlayDigest !== undefined && { overlayDigest }),
    ...(workflow && { workflow: { id: workflow.id, name: workflow.name } }),
    ...(origin && { origin }),
    ...(failedRun !== undefined && { failedRun }),
  };
}

/** Whether the end of the invocation can still come. It cannot once a caller has ended without it. */
function isPending({ close, caller }: Span, isRunning: boolean): boolean {
  return isRunning && !close && (!caller || isPending(caller, isRunning));
}

function isIncomplete(span: Span, isRunning: boolean) {
  return span.hasContradiction || (!span.close && !isPending(span, isRunning));
}

function invocationNode(span: Span, view: View): InvocationNode {
  const { path, callId, name, driver, at, uncertainEffect } = span.fact;
  const incomplete = isIncomplete(span, view.isRunning);
  const attempts = view.evidence.attempts.get(path);
  const usage = totalUsage(attempts ? [attempts] : [], !!span.close && !incomplete);
  return {
    kind: "invocation",
    path,
    ...(callId !== undefined && { callId }),
    name,
    driver,
    startedAt: at,
    ...ending(span),
    ...(incomplete && { incomplete }),
    ...(uncertainEffect && { uncertainEffect }),
    ...payloads(span, view.disclosure.payloads),
    retries: span.retries.map(retry => ({ attempt: retry.attempt, at: retry.at, reason: retry.reason })),
    ...(usage && { usage }),
    children: span.children.map(child =>
      // A fact can carry more than its type declares, so a turn is told by what every fact has.
      "type" in child ? turnNode(child, view.disclosure.conversation) : invocationNode(child, view),
    ),
  };
}

function ending({ close }: Span): Pick<InvocationNode, "status" | "finishedAt" | "error"> {
  if (!close) {
    return { status: "unfinished" };
  }
  const { status, at, error } = close;
  return { status, ...(at !== undefined && { finishedAt: at }), ...(error !== undefined && { error }) };
}

function payloads({ fact: { input }, close }: Span, isAllowed: boolean) {
  const { output, errorText } = close ?? {};
  return {
    ...(input && { input: disclosed(input, isAllowed) }),
    ...(output && { output: disclosed(output, isAllowed) }),
    ...(errorText && { errorText: disclosed(errorText, isAllowed) }),
  };
}

function turnNode({ index, attempt, at, messages }: TurnFact, isAllowed: boolean): TurnNode {
  return { kind: "turn", index, attempt, at, messages: disclosed(messages, isAllowed) };
}

function disclosed<T>(field: Restricted<T>, isAllowed: boolean): Disclosed<T> {
  return isAllowed && field.captured ? { value: field.value } : { redacted: true };
}
