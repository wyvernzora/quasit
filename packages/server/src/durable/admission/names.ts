import type { TaskRevision } from "@quasit/core";

import { maxNameBytes } from "../journal/ceilings.js";

import type { Graph, Tasks } from "./graph.js";

type DriverOf = (target: string) => string | undefined;

/**
 * The target of a call whose path and names do not fit their room in the run's records, with the bytes that they take,
 * if the run can make one. `driverOf` is asked for the driver of a tool that is no task. Where it knows none, only the
 * target counts.
 */
export function overlongCall({ reached, tasks }: Graph, maxDepth: number, driverOf: DriverOf) {
  for (const [target, level] of deepestCalls(reached, tasks, maxDepth)) {
    const task = tasks.get(target);
    const names = task ? [target, task.manifest.driver, task.revision] : [target, driverOf(target) ?? ""];
    const bytes = names.map(escapedBytes).reduce((sum, length) => sum + length, longestPath(level));
    if (bytes > maxNameBytes) {
      return { target, bytes };
    }
  }
  return undefined;
}

/** What the run can call, the root included, each with the deepest level at which it can be called. */
function deepestCalls(reached: readonly TaskRevision[], tasks: Tasks, maxDepth: number) {
  const deepest = new Map<string, number>();
  // A call beyond `maxDepth` is refused, but recorded. A cycle ends too: core refuses one before it makes any call.
  const last = Math.min(maxDepth + 1, reached.length);
  let called = new Set(reached.slice(0, 1).map(({ manifest }) => manifest.name));
  for (let level = 0; level <= last; level += 1) {
    for (const target of called) {
      deepest.set(target, level);
    }
    const callers = [...called].flatMap(target => tasks.get(target) ?? []);
    called = new Set(callers.flatMap(({ manifest }) => manifest.tools ?? []).map(({ target }) => target));
  }
  return deepest;
}

/**
 * Core numbers each call that a task issues, also those it refuses, so `maxToolCalls` does not bound the number. It
 * goes up by one, so it stays at 16 digits.
 */
const longestNumber = String(Number.MAX_SAFE_INTEGER).length;

/** The bytes of `0` and, for each level below the root, a slash and a number. */
const longestPath = (level: number) => 1 + level * (1 + longestNumber);

/** The bytes that a name takes within the quotes of a JSON text. */
const escapedBytes = (name: string) => Buffer.byteLength(JSON.stringify(name)) - 2;
