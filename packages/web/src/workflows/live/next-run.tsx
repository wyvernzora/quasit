import { nextText } from "../words.js";

import type { LiveWorkflow } from "./entries.js";
import { useStanding } from "./standing.js";

/** When the schedule of a workflow starts it next, for its row and its page. Nothing where it does not. */
export function NextRun({ workflow }: { readonly workflow: LiveWorkflow }) {
  const { nextAt } = useStanding(workflow);
  return (
    nextAt !== undefined && (
      <span className="block text-[12.5px] text-muted-foreground">Next: {nextText(nextAt, Date.now())}</span>
    )
  );
}
