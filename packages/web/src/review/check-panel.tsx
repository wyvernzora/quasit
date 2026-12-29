import { Icon } from "../controls/icon.js";
import { Panel, PanelTitle } from "../controls/panel.js";
import { ReadFailure, Reading } from "../controls/read-failure.js";
import { useCheck } from "../draft/check.js";
import type { DraftState } from "../draft/store.js";

import { type CheckFound, checkLines, checkTitle } from "./check-words.js";
import { type Owned, ownerNames } from "./owners.js";

interface Props {
  /** The deployed commit, the scope of the check. */
  readonly commit: string;
  readonly draft: DraftState;
  readonly owned: readonly Owned[];
  readonly ownerOf: (path: string) => Owned;
  /** The check that refused the last publish, shown in place of the panel's own. */
  readonly refused: CheckFound | undefined;
}

/**
 * The Check panel: `POST /check` of the draft's files through the checker a task's Code tab uses, made when the panel
 * is shown and again once typing pauses as the files change, one at a time.
 */
export function CheckPanel({ commit, draft, owned, ownerOf, refused }: Props) {
  const check = useCheck(commit, draft);
  return (
    <Panel role="region" aria-label="Check">
      <PanelTitle>Check</PanelTitle>
      {refused !== undefined ? (
        checkResult(refused, owned, ownerOf)
      ) : check.error !== undefined ? (
        checkFailure(check.error, check.off, check.reload)
      ) : check.data === undefined || !check.current ? (
        <Reading what="The check" error={undefined} onRetry={check.reload} />
      ) : (
        checkResult(check.data, owned, ownerOf)
      )}
    </Panel>
  );
}

/** Why there is no check: a server that takes no files, which checks a publish anyway, or a read to try again. */
const checkFailure = (error: string, off: boolean, reload: () => void) =>
  off ? (
    <p role="alert" className="text-bad">
      {error}. Publishing checks the draft all the same.
    </p>
  ) : (
    <ReadFailure what="The check" error={error} onRetry={reload} />
  );

/** What a check found: that it passed or not, and a line for each thing that keeps it from passing. */
const checkResult = (found: CheckFound, owned: readonly Owned[], ownerOf: Props["ownerOf"]) => (
  <>
    <span className={"flex items-center gap-1.5 font-semibold " + (found.ok ? "text-ok" : "text-bad")}>
      <Icon name={found.ok ? "ok" : "failed"} />
      {checkTitle(found, ownerNames(owned))}
    </span>
    {!found.ok &&
      checkLines(found, ownerOf).map((line, index) => (
        <span key={index} className="text-[12.5px] font-medium [overflow-wrap:anywhere] text-bad">
          {line}
        </span>
      ))}
  </>
);
