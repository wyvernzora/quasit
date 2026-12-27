import { useEffect, useRef, useState } from "react";

import { get, type RunAnswer, runPath, type RunSummary } from "./api.js";
import { formatDuration } from "./row-text.js";
import { callTree } from "./trace.js";

/**
 * How long each run took, by its ID, from its root call in its trace. A run summary has no duration, so each finished
 * run's trace is read once; a running one is read again once it has finished, and a failed read on the next refresh.
 */
export function useTook(runs: readonly RunSummary[] | undefined) {
  const [took, setTook] = useState<Readonly<Record<string, string>>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    for (const { runId, status } of runs ?? []) {
      if (status === "running" || asked.current.has(runId)) continue;
      asked.current.add(runId);
      get<RunAnswer>(runPath(runId)).then(
        ({ run, events }) => {
          const ms = callTree(events, run.status)[0]?.durationMs;
          setTook(previous => ({ ...previous, [runId]: ms === undefined ? "" : formatDuration(ms) }));
        },
        () => {
          asked.current.delete(runId);
        },
      );
    }
  }, [runs]);
  return took;
}
