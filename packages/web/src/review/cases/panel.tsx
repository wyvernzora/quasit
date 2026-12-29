import { useCaseRuns } from "../../cases/use-runs.js";
import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { Help, Panel, PanelTitle } from "../../controls/panel.js";
import { Reading } from "../../controls/read-failure.js";
import { useSay } from "../../controls/toast.js";

import { type ReviewCase, runnable } from "./listed.js";
import { caseRow, casesSummary, ranText } from "./words.js";

interface Props {
  /** The changed tasks' cases, none until they are read. */
  readonly cases: readonly ReviewCase[] | undefined;
  /** The read the cases wait for. */
  readonly read: { readonly error?: string | undefined; readonly reload: () => void };
}

/** The Cases panel: the saved cases of the tasks the draft changes, how each stands on it, and a button to run them. */
export function CasesPanel({ cases, read }: Props) {
  return (
    <Panel role="region" aria-label="Cases" className="[overflow-wrap:anywhere]">
      <PanelTitle>Cases</PanelTitle>
      {cases ? (
        <>
          <span>{casesSummary(cases)}</span>
          {cases.map(caseLine)}
          <RunCases cases={cases} />
        </>
      ) : (
        <Reading what="The cases" error={read.error} onRetry={read.reload} />
      )}
    </Panel>
  );
}

function caseLine(each: ReviewCase) {
  const { icon, tone, name, line } = caseRow(each);
  return (
    <div key={each.saved.path} className="flex items-start gap-2 border-t border-hairline pt-1.5">
      <span className={"flex " + tone}>
        <Icon name={icon} />
      </span>
      <span className="min-w-0">
        <span className="block">{name}</span>
        <span className="line-clamp-3 text-[12.5px] text-muted-foreground" title={line}>
          {line}
        </span>
      </span>
    </div>
  );
}

/** Run the cases on the draft, off while none can run or some do and, with why, while the draft keeps a test from it. */
function RunCases({ cases }: { readonly cases: readonly ReviewCase[] }) {
  const say = useSay();
  const { run, waiting, off } = useCaseRuns();
  const all = runnable(cases).map(({ saved }) => saved);
  const onRun = () => {
    run(all, count => {
      say(ranText(count), "info");
    });
  };
  return (
    <>
      <ConsoleButton className="self-start" disabled={off || all.length === 0} onClick={onRun}>
        <Icon name="play" />
        Run cases on this draft
      </ConsoleButton>
      {waiting !== undefined && <Help>{waiting}</Help>}
    </>
  );
}
