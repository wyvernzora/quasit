import type { CaseVersion, SavedCase } from "@quasit/api/internal";

import { changeText, saveAction } from "../../cases/edits.js";
import { caseSource } from "../../cases/source.js";
import { linkedNow } from "../../tasks/linked.js";
import { runCases, startAction, useIsRunning } from "../../cases/tests.js";
import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { Help, Note } from "../../controls/panel.js";
import { ReadFailure } from "../../controls/read-failure.js";
import { useSay } from "../../controls/toast.js";
import { tabHash } from "../../routes/hashes.js";
import { CommandButton } from "../../run/header.js";
import { NotKnown } from "../../run/commands-view.js";
import { commandOf } from "../../saved/command.js";
import { draft } from "../../saved/members.js";
import { openedText, openFrom } from "../test-panel/source.js";

import { canRun, casesOf, useListed } from "./listed.js";
import { CasesTable } from "./table.js";
import { ranText, runAllLabel } from "./words.js";

/** The cases of a task in the Draft, by name. */
export const useTaskCases = (taskId: string): readonly CaseVersion[] =>
  casesOf(taskId, draft.useSnapshot().value?.cases ?? []);

const showPanel = (taskId: string) => {
  location.hash = tabHash(taskId, "code");
};

interface Props {
  readonly taskId: string;
  readonly cases: readonly CaseVersion[];
}

/** A task's Test tab: its saved cases with their last results, run one at a time, alone or all of them. */
export function TaskCases({ taskId, cases }: Props) {
  const { listed, error, reload } = useListed(cases);
  const run = useRun(taskId);
  const say = useSay();
  const open = (whole: SavedCase) => {
    const source = caseSource(whole, linkedNow());
    openFrom(taskId, source);
    showPanel(taskId);
    say(openedText(source), "info");
  };
  if (cases.length === 0) {
    return noCases(taskId);
  }
  const runnable = listed.filter(canRun).map(({ version }) => version);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2.5">
        <CommandButton isInert={run.isRunning || runnable.length === 0} onPress={() => void run.start(runnable)}>
          <Icon name="play" />
          {runAllLabel(runnable.length)}
        </CommandButton>
        <Help>Each runs as the draft has it, with nothing live. A result is kept while this page is loaded.</Help>
      </div>
      {lostAnswers(taskId)}
      {error !== undefined && <ReadFailure what="The cases" error={error} onRetry={reload} />}
      <CasesTable cases={listed} isRunning={run.isRunning} onRun={version => void run.start([version])} onOpen={open} />
    </>
  );
}

function useRun(taskId: string) {
  const say = useSay();
  const start = async (cases: readonly CaseVersion[]) => {
    const tests = await runCases(taskId, cases);
    if (tests) {
      say(ranText(cases, tests, draft.snapshot().value), "info");
    }
  };
  return { isRunning: useIsRunning(taskId), start };
}

/** What nobody knows whether it was done, which can be the deletion of the last case. */
const lostAnswers = (taskId: string) => (
  <>
    <NotKnown what="the test was started. Look for it in Runs" command={commandOf(startAction(taskId))} />
    <NotKnown what={changeText} command={commandOf(saveAction(taskId))} />
  </>
);

const noCases = (taskId: string) => (
  <>
    {lostAnswers(taskId)}
    <Note
      title="No saved cases"
      action={
        <ConsoleButton
          onClick={() => {
            showPanel(taskId);
          }}
        >
          Open the test panel
        </ConsoleButton>
      }
    >
      Run a test in the test panel, then save it as a case.
    </Note>
  </>
);
