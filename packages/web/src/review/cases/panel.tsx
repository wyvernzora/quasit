import type { CaseVersion, ReviewView } from "@quasit/api/internal";

import { startAction, useCaseTests, useIsRunning } from "../../cases/tests.js";
import { Icon } from "../../controls/icon.js";
import { Help, Panel, PanelTitle } from "../../controls/panel.js";
import { ReadFailure, Reading } from "../../controls/read-failure.js";
import { useSay } from "../../controls/toast.js";
import { NotKnown } from "../../run/commands-view.js";
import { CommandButton } from "../../run/header.js";
import { commandOf } from "../../saved/command.js";
import { draft, type Members } from "../../saved/members.js";
import { workspace } from "../../saved/workspace.js";
import { LastResult, SubLine } from "../../task/cases/last-result.js";
import { canRun, type ListedCase, useListed } from "../../task/cases/listed.js";
import { runAllLabel } from "../../task/cases/words.js";
import { versionMark } from "../../tasks/saved.js";
import type { Names } from "../names.js";

import { runReviewed } from "./run.js";

interface Props {
  readonly view: ReviewView;
  /** What the candidate has, and its cases of the tasks that it changes, if it was read while it was the Draft. */
  readonly candidate: Members | undefined;
  readonly cases: readonly CaseVersion[] | undefined;
  readonly names: Names;
}

/** The Cases panel: the cases of the changed tasks, how each stands on the candidate, and a button to run them. */
export function CasesPanel({ view, candidate, cases, names }: Props) {
  const isDraft = workspace.useSnapshot().value?.heads.draftId === view.review.snapshotId;
  const { error } = draft.useSnapshot();
  return (
    <Panel role="region" aria-label="Cases" className="[overflow-wrap:anywhere]">
      <PanelTitle>Cases</PanelTitle>
      {candidate && cases && <Cases {...{ view, candidate, cases, names, isDraft }} />}
      {!candidate && isDraft && <Reading what="The cases" error={error} onRetry={() => void draft.refresh()} />}
      {!isDraft && <Help>The draft is another one by now, so no cases are run for this review.</Help>}
    </Panel>
  );
}

interface CasesProps extends Props {
  readonly candidate: Members;
  readonly cases: readonly CaseVersion[];
  readonly isDraft: boolean;
}

function Cases({ view: { changes }, candidate, cases, names, isDraft }: CasesProps) {
  const say = useSay();
  const { listed, error, reload } = useListed(cases);
  const taskIds = [...new Set(cases.map(({ taskId }) => taskId))];
  const isRunning = useIsRunning(...taskIds);
  const runnable = listed.filter(canRun).map(({ version }) => version);
  if (cases.length === 0) {
    return <span>These tasks have no cases.</span>;
  }
  return (
    <>
      {error !== undefined && <ReadFailure what="The cases" error={error} onRetry={reload} />}
      {listed.map(one => (
        <CaseLine key={one.version.caseId} {...{ listed: one, changes, candidate, names }} />
      ))}
      <CommandButton
        className="self-start"
        isInert={!isDraft || isRunning || runnable.length === 0}
        onPress={() => void runReviewed(runnable, candidate, say)}
      >
        <Icon name="play" />
        {runAllLabel(runnable.length)}
      </CommandButton>
      {taskIds.map(taskId => (
        <NotKnown
          key={taskId}
          what="the test was started. Look for it in Runs"
          command={commandOf(startAction(taskId))}
        />
      ))}
    </>
  );
}

interface LineProps extends Pick<CasesProps, "candidate" | "names"> {
  readonly listed: ListedCase;
  readonly changes: ReviewView["changes"];
}

/** A case by its name and its task, with what the draft makes of it, why it cannot be run, and its last result. */
function CaseLine({ listed: { version, fault }, changes, candidate, names }: LineProps) {
  const { caseId, taskId, versionId, name } = version;
  const change = changes.cases.find(one => one.caseId === caseId);
  const mark = change && versionMark(versionId, change.before?.versionId);
  return (
    <div className="border-t border-hairline pt-1.5">
      <span className="block font-semibold">{name}</span>
      <SubLine>{["in " + names.task(taskId), ...(mark === undefined ? [] : [mark])].join(" · ")}</SubLine>
      {fault !== undefined && <span className="block font-semibold text-bad">{fault}</span>}
      <LastResult test={useCaseTests().get(caseId)} now={candidate} />
    </div>
  );
}
