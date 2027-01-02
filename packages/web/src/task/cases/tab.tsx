import type { SavedCase } from "../../cases/list.js";
import { useCaseRuns } from "../../cases/use-runs.js";
import { canRun } from "../../cases/words.js";
import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { Help, Note } from "../../controls/panel.js";
import { Reading } from "../../controls/read-failure.js";
import { useSay } from "../../controls/toast.js";
import { useDraftState } from "../../draft/store.js";
import { codeHash } from "../../routes/hashes.js";
import type { TaskEntry } from "../../tasks/entries.js";
import { unlistedText } from "../../tasks/unlisted.js";

import { CasesTable, type OpenedCase } from "./table.js";
import type { useTaskCases } from "./use-cases.js";
import { casesNote, ranText, runAllLabel } from "./words.js";

/** Show the task's Code tab, which holds its test panel. */
const showPanel = (task: string) => {
  location.hash = codeHash(task);
};

/** What cases are and what their results are for, over the tabs. */
export function CasesNote({ commit }: { readonly commit: string | undefined }) {
  const draft = useDraftState();
  return (
    <div className="flex items-center gap-2 text-ink-2">
      <Icon name="draft" />
      <span>{casesNote(draft, commit)}</span>
    </div>
  );
}

interface Props {
  readonly task: TaskEntry;
  readonly commit: string | undefined;
  readonly cases: ReturnType<typeof useTaskCases>;
  /** Have the test panel take a case, or begin anew. */
  readonly onOpen: (opened: OpenedCase) => void;
  readonly onNew: () => void;
}

/** A task's Test tab: its saved cases with their last results, run one at a time, alone or all of them. */
export function TaskCases({ task, commit, cases: { list, error, reload, markOf }, ...panel }: Props) {
  if (task.path === undefined) {
    return <p className="text-muted-foreground">{unlistedText(task.unlisted)}</p>;
  }
  if (list === undefined) {
    return <Reading what="The files" error={error} onRetry={reload} />;
  }
  return <CasesRead task={task.name} cases={list} markOf={markOf} commit={commit} {...panel} />;
}

interface ReadProps extends Pick<Props, "commit" | "onOpen" | "onNew"> {
  readonly task: string;
  readonly cases: readonly SavedCase[];
  readonly markOf: Props["cases"]["markOf"];
}

function CasesRead({ task, cases, markOf, commit, onOpen, onNew }: ReadProps) {
  const say = useSay();
  const draft = useDraftState();
  const { run, waiting, off } = useCaseRuns();
  const onRunAll = () => {
    run(cases, count => {
      say(ranText(count, draft, commit), "info");
    });
  };
  return (
    <>
      {tabButtons({ task, cases, off, waiting, onRunAll, onNew })}
      {cases.length === 0 ? (
        noCases(task, draft.status === "off")
      ) : (
        <CasesTable
          cases={cases}
          markOf={markOf}
          off={off}
          onRun={saved => {
            run([saved]);
          }}
          onOpen={opened => {
            onOpen(opened);
            showPanel(task);
          }}
        />
      )}
    </>
  );
}

interface TabButtons extends Pick<ReadProps, "task" | "cases" | "onNew"> {
  readonly off: boolean;
  /** Why no case may start now, when the draft keeps one from it. */
  readonly waiting: string | undefined;
  readonly onRunAll: () => void;
}

/** The buttons over the table: run every case, and a new test in the test panel. */
const tabButtons = ({ task, cases, off, waiting, onRunAll, onNew }: TabButtons) => (
  <div className="flex flex-wrap items-center gap-2">
    <ConsoleButton disabled={off || !cases.some(canRun)} onClick={onRunAll}>
      <Icon name="play" />
      {runAllLabel(cases)}
    </ConsoleButton>
    <ConsoleButton
      onClick={() => {
        onNew();
        showPanel(task);
      }}
    >
      New test in the test panel
    </ConsoleButton>
    {waiting !== undefined && <Help>{waiting}</Help>}
  </div>
);

/** What stands in for the table without a case: how to make one, which only a server that keeps drafts can store. */
const noCases = (task: string, draftsOff: boolean) =>
  draftsOff ? (
    <Note title="No saved cases">Save one with quasit run --save-case on the command line.</Note>
  ) : (
    <Note
      title="No saved cases"
      action={
        <ConsoleButton
          onClick={() => {
            showPanel(task);
          }}
        >
          Open the test panel
        </ConsoleButton>
      }
    >
      Run a test in the test panel, then save it as a case.
    </Note>
  );
