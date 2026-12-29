import { useEffect, useMemo, useState } from "react";

import { readRun } from "../../api/runs.js";
import { useRead } from "../../reads/use-read.js";

import type { CallPath } from "./call-paths.js";
import { caseAnswers, caseSource } from "./case-source.js";
import { newTest, runSource, type Source } from "./recorded.js";
import { readStatus } from "./run.js";
import { chooseTyped, settled, type TestSource, tookCaseBefore, useSourceOf } from "./source.js";

/**
 * Read a run as a test's source, once: what the panel takes from it, found as it is read. A run with no input to
 * take, as one that failed before its first call, fails the read as any other failure does.
 */
export const loadSource = (runId: string) =>
  readRun(runId).then(answer => {
    const source = runSource(answer);
    if (source.input === undefined) {
      throw new TypeError("The run recorded no input.");
    }
    return source;
  });

/**
 * What a panel whose source is still to be taken takes now, none while that is not known: a run once it is `read`, a
 * case once the panel's `rows` are, since it may name its live tools by a prefix, and a new test at once.
 */
export function sourceToTake(
  source: TestSource | undefined,
  read: Source | undefined,
  rows: readonly CallPath[] | undefined,
): Source | undefined {
  if (!source?.pending) {
    return undefined;
  }
  if (source.runId !== undefined) {
    return read;
  }
  if (source.opened === undefined) {
    return newTest;
  }
  return rows && caseSource(source.opened.saved, rows);
}

/** Show Typed for a case taken before the panel was mounted, since the modes it set went with the panel then shown. */
function useLeftCase(task: string) {
  const [left] = useState(() => tookCaseBefore(task));
  useEffect(() => {
    // Another case may have been opened since the first render.
    if (left && tookCaseBefore(task)) {
      chooseTyped(task);
    }
  }, []);
}

/**
 * What `task`'s test panel was opened from, a run read as the run page reads one, and what the panel takes from it:
 * once that is known, `take` is handed it, one time per choice. Until then, `waiting` says where it stands.
 */
export function useTestSource(task: string, rows: readonly CallPath[] | undefined, take: (source: Source) => void) {
  useLeftCase(task);
  const source = useSourceOf(task);
  const saved = source?.opened?.saved;
  const read = useRead(() => loadSource(source?.runId ?? ""), source?.runId);
  const recorded = useMemo(() => (saved ? caseAnswers(saved) : (read.data ?? newTest).recorded), [saved, read.data]);
  const next = sourceToTake(source, read.data, rows);
  const ready = next !== undefined;
  useEffect(() => {
    if (next) {
      take(next);
      settled(task, "pending");
    }
  }, [ready, source]);
  const status = source?.runId === undefined ? undefined : readStatus(read);
  return { source, recorded, read, status, waiting: source?.pending ? (status ?? "reading") : undefined };
}
