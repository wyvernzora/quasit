import type { ReviewView } from "@quasit/api/internal";

import { Panel, PanelTitle } from "../controls/panel.js";
import { TextLink } from "../controls/text-link.js";
import { taskHash } from "../routes/hashes.js";

import { rejectionText } from "./broken-words.js";
import type { Names } from "./names.js";

/** The Publish panel's sentence of the workflows that do something else once this is published. */
export const reachText = (workflows: readonly string[]) =>
  workflows.length > 0
    ? "Publishing makes this the live version for " + workflows.join(", ") + ", at once."
    : "No workflow does anything else once this is published.";

interface Props {
  readonly view: Pick<ReviewView, "changes" | "workflows">;
  readonly names: Names;
}

/** Who calls what changes, and which workflows could not start before either, which keeps nobody from publishing. */
export function Reach({ view: { changes, workflows }, names }: Props) {
  return (
    <Panel role="region" aria-label="Called by">
      <PanelTitle>Called by</PanelTitle>
      {changes.callers.length === 0 && <span>No other task calls these.</span>}
      {changes.callers.map(taskId => (
        <TextLink key={taskId} href={taskHash(taskId)} className="self-start font-mono text-[12px]">
          {names.task(taskId)}
        </TextLink>
      ))}
      {workflows.blocked.map(({ workflowId, blockers }) => (
        <span key={workflowId} className="text-warn">
          {names.workflow(workflowId)} cannot start, as before:{" "}
          {blockers.map(blocker => rejectionText(blocker, names)).join(" ")}
        </span>
      ))}
    </Panel>
  );
}
