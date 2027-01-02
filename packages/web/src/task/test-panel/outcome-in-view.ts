import { useEffect, useRef } from "react";

import type { testsOf } from "./store.js";

/**
 * The ref of the panel, in which the results come into view as a test is listed, since they are below the button. Those
 * that were there as the panel opened are left where they are.
 */
export function useOutcomeInView({ tests: [newest] }: ReturnType<typeof testsOf>) {
  const panel = useRef<HTMLElement>(null);
  const runId = newest?.runId;
  const seen = useRef(runId);
  useEffect(() => {
    if (runId !== undefined && runId !== seen.current) {
      panel.current?.querySelector('section[aria-label="Results"]')?.scrollIntoView();
    }
    seen.current = runId;
  }, [runId]);
  return panel;
}
