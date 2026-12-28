import type { KeyboardEvent } from "react";

import type { testPlan } from "./run.js";
import { refusalText, startTest } from "./store.js";

interface Runner {
  readonly task: string;
  readonly plan: ReturnType<typeof testPlan>;
  readonly pinned: ReadonlySet<string>;
  readonly setRefusal: (refusal: string | undefined) => void;
}

/** What the run button does: starts the plan's test, unless it may not run, and says why the server refused it. */
export const testRunner =
  ({ task, plan, pinned, setRefusal }: Runner) =>
  () => {
    if (plan.disabled || plan.body === undefined) {
      return;
    }
    setRefusal(undefined);
    void startTest(task, plan.body, pinned).then(outcome => {
      if (outcome && "error" in outcome) {
        setRefusal(refusalText(outcome.error, task));
      }
    });
  };

/** Ctrl or ⌘ Enter does what the run button does. */
export const runOnKey = (run: () => void) => (event: KeyboardEvent) => {
  if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) {
    return;
  }
  event.preventDefault();
  // A held key repeats; it starts one test, not one for each repeat answered before the next.
  if (!event.repeat) {
    run();
  }
};
