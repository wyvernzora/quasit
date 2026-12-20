import { invocationRecords, summarizeInvocation } from "./invocation-records.js";
import { addUsage } from "./invocation-usage.js";
import type { InvocationNode, RunTree } from "./run-inspection.js";
import type { RunTrace } from "./run-trace.js";
import type { TokenUsage } from "./token-usage.js";

/** Parents start before their children. Attach in start order without recursively summing subtrees. */
export function runTree(trace: RunTrace): RunTree {
  const { runId, cell, startedAt, status, incompleteTail, events } = trace;
  const calls: InvocationNode[] = [];
  const children = new Map<string, InvocationNode[]>();
  let usage: TokenUsage | undefined;
  let unfinished = false;

  for (const record of invocationRecords(events).values()) {
    const summary = summarizeInvocation(record);
    const nested: InvocationNode[] = [];
    const siblings = summary.parentId === undefined ? calls : (children.get(summary.parentId) ?? calls);
    siblings.push({ ...summary, children: nested });
    children.set(summary.invocationId, nested);
    if (!record.finish) unfinished = true;
    if (summary.usage) usage = addUsage(usage, summary.usage);
  }

  const end = events.find(event => event.type === "ended");
  if (usage && (!end || incompleteTail || unfinished)) usage.complete = false;
  return {
    runId,
    cell,
    startedAt,
    status,
    ...(incompleteTail !== undefined && { incompleteTail }),
    ...(end && { finishedAt: end.at, durationMs: end.at - startedAt }),
    ...(end?.error !== undefined && { error: end.error }),
    ...(usage && { usage }),
    calls,
  };
}
