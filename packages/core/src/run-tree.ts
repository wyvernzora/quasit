import { invocationRecords, summarizeInvocation } from "./invocation-records.js";
import { addUsage } from "./invocation-usage.js";
import { invocationNode } from "./invocation-node.js";
import type { InvocationNode, RunTree } from "./run-inspection.js";
import { runSummary } from "./run-summary.js";
import type { RunTrace } from "./run-trace.js";
import type { TokenUsage } from "./token-usage.js";

/**
 * Parents start before their children. Attach in start order without recursively summing subtrees. The tree starts from
 * the run's summary, so it answers whatever the run list answers.
 */
export function indexRunTree(trace: RunTrace) {
  const { startedAt, incompleteTail, events } = trace;
  const calls: InvocationNode[] = [];
  const nodes = new Map<string, ReturnType<typeof invocationNode>>();
  const records = invocationRecords(events);
  let usage: TokenUsage | undefined;
  let unfinished = false;

  for (const event of events) {
    if (event.type === "message") {
      nodes.get(event.invocationId)?.appendMessage({ ...event.message, at: event.at });
      continue;
    }
    if (event.type !== "started") continue;
    const record = records.get(event.invocationId);
    if (record?.start !== event) continue;
    const summary = summarizeInvocation(record);
    const entry = invocationNode(summary);
    const parent = summary.parentId === undefined ? undefined : nodes.get(summary.parentId);
    if (parent) parent.children.push(entry.node);
    else calls.push(entry.node);
    nodes.set(summary.invocationId, entry);
    if (!record.finish) unfinished = true;
    if (summary.usage) usage = addUsage(usage, summary.usage);
  }

  const end = events.find(event => event.type === "ended");
  if (usage && (!end || incompleteTail || unfinished)) usage.complete = false;
  const tree: RunTree = {
    ...runSummary(trace),
    ...(incompleteTail !== undefined && { incompleteTail }),
    ...(end && { finishedAt: end.at, durationMs: end.at - startedAt }),
    ...(end?.error !== undefined && { error: end.error }),
    ...(usage && { usage }),
    calls,
  };
  return { tree, nodes };
}
