import { type Mock, onTestFinished, vi } from "vitest";

import {
  type EvaluatedRun,
  evaluateRun,
  type HostTool,
  inMemoryCatalog,
  type JsonObject,
  type TaskCatalog,
  type TaskLimits,
  type TaskRevision,
} from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { type JournalRecord, memoryJournal } from "../../../core/test/support/journal.js";

interface Attempt extends Partial<Pick<EvaluatedRun, "signal" | "test">> {
  /** What earlier attempts recorded. */
  readonly saved?: readonly JournalRecord[];
}

/**
 * Evaluates any of these tasks, each time over a journal of its own whose clock is the process's. The driver closes when
 * the test ends.
 */
export function evaluatorFor(
  tasks: readonly TaskRevision[] | TaskCatalog,
  tools: HostTool[] = [],
  typescript = createTypeScriptDriver(),
  limits: Partial<TaskLimits> = {},
) {
  onTestFinished(() => typescript.close());
  const catalog = "snapshot" in tasks ? tasks : inMemoryCatalog(tasks);
  const onCleanupError: Mock = vi.fn();
  const host = { tasks: catalog, drivers: { typescript }, tools, limits, policy: () => true, onCleanupError };
  function start(task: string, input: JsonObject, { saved = [], ...run }: Attempt = {}) {
    const { records, ...journal } = memoryJournal(saved, Date.now);
    return { ...evaluateRun(host, { task, input, ...run }, journal), records };
  }
  return {
    onCleanupError,
    start,
    /** The task's output, or how its run failed. */
    evaluate: (...attempt: Parameters<typeof start>) => start(...attempt).result,
  };
}
