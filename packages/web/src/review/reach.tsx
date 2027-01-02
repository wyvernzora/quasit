import type { ReviewView } from "@quasit/api/internal";

import { Panel, PanelTitle } from "../controls/panel.js";
import { TextLink } from "../controls/text-link.js";
import { taskHash } from "../routes/hashes.js";

import { rejectionText } from "./broken-words.js";
import type { Names } from "./names.js";

/** The Publish panel's sentence of the automations that do something else once this is published. */
export const reachText = (automations: readonly string[]) =>
  automations.length > 0
    ? "Publishing makes this the live version for " + automations.join(", ") + ", at once."
    : "No automation does anything else once this is published.";

interface Props {
  readonly view: Pick<ReviewView, "changes" | "automations">;
  readonly names: Names;
}

/** Who calls what changes, and which automations could not start before either, which keeps nobody from publishing. */
export function Reach({ view: { changes, automations }, names }: Props) {
  return (
    <Panel role="region" aria-label="Called by">
      <PanelTitle>Called by</PanelTitle>
      {changes.callers.length === 0 && <span>No other task calls these.</span>}
      {changes.callers.map(taskId => (
        <TextLink key={taskId} href={taskHash(taskId)} className="self-start font-mono text-[12px]">
          {names.task(taskId)}
        </TextLink>
      ))}
      {automations.blocked.map(({ automationId, blockers }) => (
        <span key={automationId} className="text-warn">
          {names.automation(automationId)} cannot start, as before:{" "}
          {blockers.map(blocker => rejectionText(blocker, names)).join(" ")}
        </span>
      ))}
    </Panel>
  );
}
