import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { Help, Panel, PanelTitle } from "../controls/panel.js";
import { Reading } from "../controls/read-failure.js";

import { RemoveBrokenCases } from "./broken-cases/button.js";
import { blockerLines, checkTitle } from "./check-words.js";
import { fromTitle } from "./flight/use-focus.js";
import type { Names } from "./names.js";
import { look } from "./opened/follow.js";
import type { Examined, ReviewOpen } from "./opened/store.js";

interface Props {
  readonly open: ReviewOpen;
  /** What the changed tasks are called. */
  readonly changed: readonly string[];
  readonly names: Names;
}

/** Whether another look can find something else, which it cannot once only a new review helps. */
const isWorthALook = ({ look: stage, examined, refusal }: ReviewOpen) =>
  !refusal?.needsReview && (stage === "late" || (stage !== "failed" && examined?.state === "unfinished"));

/**
 * The Check panel: how the server found the candidate, and what keeps it from being published. A server that is busy or
 * late has not failed, so that is said in its place, with a way to ask once more.
 */
export function CheckPanel({ open, changed, names }: Props) {
  const { look: stage, lookError, examined } = open;
  return (
    <Panel role="region" aria-label="Check">
      <PanelTitle>Check</PanelTitle>
      {examined && checkResult(examined, changed, names)}
      <RemoveBrokenCases {...{ open, names }} />
      {stage === "asking" && <Help role="status">Checking the changes…</Help>}
      {stage === "failed" && <Reading what="The check" error={lookError} onRetry={fromTitle(look)} />}
      {stage === "late" && <span role="status">The server is busy, and has not ended the check yet.</span>}
      {isWorthALook(open) && (
        <ConsoleButton className="self-start" onClick={fromTitle(look)}>
          Check again
        </ConsoleButton>
      )}
    </Panel>
  );
}

/** What was found: that it passed or not, and a line for each thing that keeps it from passing. */
function checkResult(examined: Examined, changed: readonly string[], names: Names) {
  const isPassed = examined.state === "finished";
  return (
    <>
      <span className={"flex items-center gap-1.5 font-semibold " + (isPassed ? "text-ok" : "text-bad")}>
        <Icon name={isPassed ? "ok" : "failed"} />
        {checkTitle(examined, changed)}
      </span>
      {blockerLines(examined, names).map((line, index) => (
        <span key={index} className="text-[12.5px] font-medium [overflow-wrap:anywhere] whitespace-pre-wrap text-bad">
          {line}
        </span>
      ))}
    </>
  );
}
