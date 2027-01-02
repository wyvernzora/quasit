import { nextText } from "../words.js";

import type { LiveAutomation } from "./entries.js";
import { useStanding } from "./standing.js";

/** When the schedule of an automation starts it next, for its row and its page. Nothing where it does not. */
export function NextRun({ automation }: { readonly automation: LiveAutomation }) {
  const { nextAt } = useStanding(automation);
  return (
    nextAt !== undefined && (
      <span className="block text-[12.5px] text-muted-foreground">Next: {nextText(nextAt, Date.now())}</span>
    )
  );
}
