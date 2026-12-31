import type { RunMetadata, RunMetadataPage, RunPosition } from "../../../../dist/durable/history/metadata.js";
import type { RunFacts } from "../../../../dist/durable/history/summary/classification.js";

export const noFacts: RunFacts = { stops: new Map(), skips: new Map() };

export const mark = { reason: "timeout" as const, position: 5, path: "0", count: 1, detectedAt: 40 };

/** A run as a page of metadata has it, with every time that the library may not have left out. */
export function metadata(id: string, more: Partial<RunMetadata> = {}): RunMetadata {
  return {
    id,
    epoch: "1",
    status: "SUCCESS",
    attempts: 1,
    attributes: { task: "echo" },
    createdAt: 10,
    updatedAt: undefined,
    dequeuedAt: undefined,
    completedAt: undefined,
    timeoutMs: undefined,
    deadline: undefined,
    interruption: undefined,
    ...more,
  };
}

/** The page after a position, out of runs given in the order of pages. */
export function pageOf(runs: readonly RunMetadata[], limit: number, after?: RunPosition): RunMetadataPage {
  const start = after ? runs.findIndex(({ id }) => id === after.id) + 1 : 0;
  const page = runs.slice(start, start + limit);
  const last = page.at(-1);
  const follows = runs.length > start + limit;
  return { runs: page, ...(follows && last && { next: { createdAt: last.createdAt, id: last.id } }) };
}
