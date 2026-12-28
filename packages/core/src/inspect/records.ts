import type { RunEvent } from "../history/trace.js";

import type { InvocationSummary } from "./nodes.js";

export interface InvocationRecord {
  start: Extract<RunEvent, { type: "started" }>;
  retries: { at: number; reason: string }[];
  finish?: Extract<RunEvent, { type: "finished" }>;
}

/** Index a trace prefix by dispatch identity, even when names, arguments and times coincide. */
export function invocationRecords(events: readonly RunEvent[]) {
  const records = new Map<string, InvocationRecord>();
  for (const event of events) {
    if (event.type === "ended") {
      continue;
    }
    const { invocationId } = event;
    if (event.type === "started") {
      records.set(invocationId, { start: event, retries: [] });
      continue;
    }
    const record = records.get(invocationId);
    if (!record) {
      continue;
    }
    if (event.type === "retry") {
      record.retries.push({ at: event.at, reason: event.reason });
    } else if (event.type === "finished") {
      record.finish = event;
    }
  }
  return records;
}

/** Keep captured data out of tree nodes. Only a finish establishes timing and outcome. */
export function summarizeInvocation({ start, retries, finish }: InvocationRecord): InvocationSummary {
  const { invocationId, parentId, position, name, driver, revision, at } = start;
  return {
    invocationId,
    ...(parentId !== undefined && { parentId }),
    position,
    name,
    driver,
    ...(revision !== undefined && { revision }),
    startedAt: at,
    retries,
    status: finish?.status ?? "unfinished",
    ...(finish && { finishedAt: finish.at, durationMs: finish.at - at }),
    ...(finish?.error !== undefined && { error: finish.error }),
    ...(finish?.usage && { usage: finish.usage }),
  };
}
