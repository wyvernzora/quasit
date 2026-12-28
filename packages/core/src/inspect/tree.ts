import { addUsage } from "../history/usage.js";
import { runSummary } from "../history/summary.js";
import type { RunTrace } from "../history/trace.js";
import type { TokenUsage } from "../token-usage.js";

import type { InvocationNode, RunTree } from "./nodes.js";
import { invocationNode } from "./node.js";
import { type InvocationRecord, invocationRecords, summarizeInvocation } from "./records.js";

/**
 * Parents start before their children. Attach in start order without recursively summing subtrees. The tree starts from
 * the run's summary, so it answers whatever the run list answers.
 */
export function indexRunTree(trace: RunTrace) {
  const { startedAt, incompleteTail, events } = trace;
  const { calls, nodes, usage, unfinished } = indexCalls(events);
  const end = events.find(event => event.type === "ended");
  if (usage && (!end || incompleteTail || unfinished)) {
    usage.complete = false;
  }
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

interface CallIndex {
  readonly calls: InvocationNode[];
  readonly nodes: Map<string, ReturnType<typeof invocationNode>>;
  usage: TokenUsage | undefined;
  unfinished: boolean;
}

function indexCalls(events: RunTrace["events"]) {
  const index: CallIndex = { calls: [], nodes: new Map(), usage: undefined, unfinished: false };
  const records = invocationRecords(events);
  for (const event of events) {
    if (event.type === "message") {
      index.nodes.get(event.invocationId)?.appendMessage({ ...event.message, at: event.at });
      continue;
    }
    if (event.type !== "started") {
      continue;
    }
    const record = records.get(event.invocationId);
    if (record?.start === event) {
      addCall(index, record);
    }
  }
  return index;
}

function addCall(index: CallIndex, record: InvocationRecord) {
  const summary = summarizeInvocation(record);
  const entry = invocationNode(summary);
  const parent = summary.parentId === undefined ? undefined : index.nodes.get(summary.parentId);
  if (parent) {
    parent.children.push(entry.node);
  } else {
    index.calls.push(entry.node);
  }
  index.nodes.set(summary.invocationId, entry);
  if (!record.finish) {
    index.unfinished = true;
  }
  if (summary.usage) {
    index.usage = addUsage(index.usage, summary.usage);
  }
}
