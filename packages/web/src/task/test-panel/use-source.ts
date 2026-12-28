import { useEffect } from "react";

import { get, type RunAnswer } from "../../api/client.js";
import { runPath } from "../../api/paths.js";
import { useRead } from "../../reads/use-read.js";

import { runSource, type Source } from "./recorded.js";
import { readStatus } from "./run.js";
import { settled, useSourceOf } from "./source.js";

const nothing: Source = { input: undefined, recorded: new Map() };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether an answer holds a run and the events of its trace, as `GET /runs/<id>` answers. */
const isRun = (answer: unknown): answer is RunAnswer =>
  isObject(answer) && isObject(answer.run) && typeof answer.run.status === "string" && Array.isArray(answer.events);

/**
 * Read a run as a test's source, once: what the panel takes from it, found as it is read. An answer that is not a
 * run fails the read, as any other failure does, and so does a run with no input to take, as one that failed before
 * its first call.
 */
export const loadSource = (runId: string) =>
  get<unknown>(runPath(runId)).then(answer => {
    if (!isRun(answer)) {
      throw new TypeError("The answer is not a run.");
    }
    const source = runSource(answer);
    if (source.input === undefined) {
      throw new TypeError("The run recorded no input.");
    }
    return source;
  });

/**
 * The run `task`'s test panel was opened from, read as the run page reads a run, and what the panel takes from it:
 * once it is read after being chosen, `take` is handed its input and recorded answers, one time per choice. Until
 * then, `waiting` says where its read stands.
 */
export function useTestSource(task: string, take: (source: Source) => void) {
  const source = useSourceOf(task);
  const read = useRead(() => loadSource(source?.runId ?? ""), source?.runId);
  const taken = read.data ?? nothing;
  const ready = read.data !== undefined && source?.pending === true;
  useEffect(() => {
    if (!ready) {
      return;
    }
    take(taken);
    settled(task, "pending");
  }, [ready, taken]);
  const status = source && readStatus(read);
  return { source, recorded: taken.recorded, read, status, waiting: source?.pending === true ? status : undefined };
}
