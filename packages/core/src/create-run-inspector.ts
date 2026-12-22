import type { Conversation } from "./conversation.js";
import { invocationRecords, summarizeInvocation } from "./invocation-records.js";
import type { InvocationDetails, RunTree } from "./run-inspection.js";
import type { RunReader } from "./run-store.js";
import { runSummary } from "./run-summary.js";
import type { RunSummary } from "./run-trace.js";
import { indexRunTree } from "./run-tree.js";

/** Read-only inspection. Missing and inaccessible runs both return undefined. */
export interface RunInspector {
  list(): AsyncIterable<RunSummary>;
  conversation(runId: string, invocationId: string): Promise<Conversation | undefined>;
  tree(runId: string): Promise<RunTree | undefined>;
  invocation(runId: string, invocationId: string): Promise<InvocationDetails | undefined>;
}

/** Use the caller's reader on every request so permission changes apply between views. */
export function createRunInspector(reader: RunReader): RunInspector {
  return {
    async *list() {
      for await (const entry of reader.list()) yield runSummary(entry);
    },
    async tree(runId) {
      const trace = await reader.read(runId);
      return trace?.runId === runId ? indexRunTree(trace).tree : undefined;
    },
    async conversation(runId, invocationId) {
      const trace = await reader.read(runId);
      if (trace?.runId !== runId) return undefined;
      const entry = indexRunTree(trace).nodes.get(invocationId);
      if (!entry) return undefined;
      const { status, error, children } = entry.node;
      const messages = children.flatMap(child => (child.kind === "turn" ? child.messages : []));
      if (!messages.length) return undefined;
      return {
        runId,
        invocationId,
        status,
        runStatus: trace.status,
        ...(error !== undefined && { error }),
        ...(trace.incompleteTail && { incompleteTail: true }),
        messages,
      };
    },
    async invocation(runId, invocationId) {
      const trace = await reader.read(runId);
      if (trace?.runId !== runId) return undefined;
      const record = invocationRecords(trace.events).get(invocationId);
      if (!record) return undefined;
      const { status, incompleteTail } = trace;
      const { start, finish } = record;
      return {
        runId,
        runStatus: status,
        ...(incompleteTail !== undefined && { incompleteTail }),
        ...summarizeInvocation(record),
        ...(start.input && { input: start.input }),
        ...(finish?.output && { output: finish.output }),
        ...(finish?.errorText !== undefined && { errorText: finish.errorText }),
      };
    },
  };
}
