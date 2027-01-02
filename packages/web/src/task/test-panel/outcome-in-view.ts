import { useEffect, useRef } from "react";

import type { testsOf } from "./store.js";

/**
 * The ref of the panel, in which what came of a start comes into view: the results, which are below the button, or the
 * first value that the server refused. Results that were there as the panel opened are left where they are, as is
 * everything for somebody who went on to another field meanwhile.
 */
export function useOutcomeInView({ tests: [newest], refused, starting }: ReturnType<typeof testsOf>) {
  const panel = useRef<HTMLElement>(null);
  const runId = newest?.runId;
  const seen = useRef(runId);
  const focused = useRef<Element | null>(null);
  useEffect(() => {
    if (starting) {
      focused.current = document.activeElement;
    }
  }, [starting]);
  const show = (selector: string, block: ScrollLogicalPosition) => {
    if (document.activeElement === focused.current) {
      panel.current?.querySelector(selector)?.scrollIntoView({ block });
    }
  };
  useEffect(() => {
    if (runId !== undefined && runId !== seen.current) {
      show('section[aria-label="Results"]', "start");
    }
    seen.current = runId;
  }, [runId]);
  useEffect(() => {
    if (refused) {
      // In the middle, as the button stays over the end of the panel.
      show('[id^="error-"]', "center");
    }
  }, [refused]);
  return panel;
}
