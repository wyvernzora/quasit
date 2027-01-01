import { onTestFinished } from "vitest";

import {
  type DriverEvent,
  type EvaluatedRun,
  type EvaluationHost,
  evaluateRun,
  type HostTool,
  inMemoryCatalog,
  type JsonObject,
  type TaskDriver,
  type TaskRevision,
} from "@quasit/core";

import { type JournalRecord, memoryJournal } from "../../../core/test/support/journal.js";

import { classifier, grantsLookup } from "./classifier.js";

interface Attempt extends Partial<Pick<EvaluatedRun, "signal" | "test">> {
  /** What earlier attempts recorded. */
  readonly saved?: readonly JournalRecord[];
  /** Gets each event of the run's inference tasks, as the driver emits it. */
  readonly onEvent?: (event: DriverEvent) => void;
}

function observed(driver: TaskDriver, onEvent: (event: DriverEvent) => void): TaskDriver {
  return {
    versions: driver.versions,
    close: () => driver.close(),
    open: (artifact, contract, invocation) =>
      driver.open(artifact, contract, {
        ...invocation,
        emit(event) {
          invocation.emit(event);
          onEvent(event);
        },
      }),
  };
}

/** Evaluates any of these tasks, each time over a journal of its own. The driver closes when the test ends. */
export function evaluatorFor(
  inference: TaskDriver,
  tasks: TaskRevision[] = [classifier],
  tools: HostTool[] = [],
  { drivers, ...overrides }: Partial<EvaluationHost> = {},
) {
  onTestFinished(() => inference.close());
  function start(task: string, input: JsonObject, { saved, onEvent = () => undefined, ...run }: Attempt = {}) {
    const host = {
      tasks: inMemoryCatalog(tasks),
      drivers: { inference: observed(inference, onEvent), ...drivers },
      tools,
      policy: grantsLookup,
      ...overrides,
    };
    const { records, ...journal } = memoryJournal(saved, Date.now);
    return { ...evaluateRun(host, { task, input, ...run }, journal), records };
  }
  return {
    start,
    /** The task's output, or how its run failed. */
    evaluate: (...attempt: Parameters<typeof start>) => start(...attempt).result,
  };
}
