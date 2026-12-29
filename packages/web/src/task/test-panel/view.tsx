import { useMemo, useState } from "react";

import type { Files } from "../../api/client.js";
import type { ReadState } from "../code/view.js";
import { useSavedCases } from "../../cases/use-saved-cases.js";
import type { ContractsAnswer } from "../../tasks/may-call.js";
import type { Problem } from "../../settings/document.js";
import type { TaskEntry } from "../../tasks/entries.js";
import type { Readiness } from "../../draft/check.js";

import { callPaths } from "./call-paths.js";
import { TestAgainst } from "./against.js";
import { TestCallRows } from "./call-rows.js";
import { TestFooter } from "./footer.js";
import { TestInput } from "./input.js";
import { modeCounts, type Modes } from "./modes.js";
import { sourceOffer } from "./offer.js";
import { offerable } from "./pins.js";
import { TestResults } from "./results.js";
import { readStatus, testPlan } from "./run.js";
import { runOnKey, testRunner } from "./start.js";
import { useTests } from "./store.js";
import { useTestPlan } from "./use-plan.js";
import { useTestSource } from "./use-source.js";

interface Props {
  readonly task: TaskEntry;
  readonly tasks: readonly TaskEntry[];
  readonly commit: string | undefined;
  readonly contracts: ReadState<ContractsAnswer>;
  /** Published's files, none until they are read, which with the draft's hold the task's saved cases. */
  readonly published: Files | undefined;
  /** Whether the draft and, for a task with a path, the check let a test start. */
  readonly check: Readiness;
  readonly problems: readonly Problem[];
  /** How many errors the Problems strip shows, which keep the tests from running. */
  readonly errors: number;
  readonly hidden: boolean;
  readonly shown: boolean;
}

/**
 * The test panel of a task's Code tab: the typed input, a mode for each target the run can call, the run button and
 * the tests run since the page was loaded, and when it was opened from a run, that run's answers to pin. Ctrl or ⌘
 * Enter anywhere in it does what the button does.
 */
export function TaskTestPanel(props: Props) {
  const { task, commit, contracts, check, errors, hidden, shown } = props;
  const { input, modes, mocks, pins, pin, unpin, take, setInput, setMode, setMock } = useTestPlan(task.name);
  const { tests, starting } = useTests(task.name);
  const [refusal, setRefusal] = useState<string>();
  const paths = useCallPaths(props);
  const rows = paths?.rows;
  const { source, recorded, read, status, waiting } = useTestSource(task.name, rows, take);
  const cases = useSavedCases(task.path, props.published) ?? [];
  const plan = testPlan({
    ...{ task: task.name, rows: rows ?? [], modes, mocks, input, errors, starting, check, recorded },
    ...{ contracts: readStatus(contracts), source: waiting },
  });
  const run = testRunner({ task: task.name, plan, pinned: pinnedTargets(modes), setRefusal });
  return (
    <aside
      aria-label="Test panel"
      hidden={hidden}
      className="min-h-0 overflow-auto border-l border-border bg-muted"
      onKeyDown={runOnKey(run)}
    >
      <div className="flex flex-col gap-3 px-3.5 pt-3 pb-4">
        {panelHeading(commit)}
        <TestInput task={task.name} {...{ source, cases, input, setInput, unpin, shown }} error={plan.inputError} />
        <TestCallRows
          {...{ paths, contracts, modes, mocks, setMode, setMock, recorded, pin }}
          runId={source?.runId}
          mockErrors={plan.mockErrors}
        >
          {source?.runId !== undefined &&
            sourceOffer({ runId: source.runId, targets: offerable(rows ?? [], recorded, pins), status, read, pin })}
        </TestCallRows>
        <TestFooter plan={plan} counts={modeCounts(rows ?? [], modes, recorded)} refusal={refusal} onRun={run} />
        {tests.length > 0 && <TestResults task={task} tests={tests} shown={shown} />}
      </div>
    </aside>
  );
}

/** The paths to list, which change only with what they are read from, not with each key typed into the input. */
const useCallPaths = ({ task, tasks, contracts, problems }: Props) =>
  useMemo(
    () => contracts.data && callPaths(task, tasks, contracts.data, problems),
    [task, tasks, contracts.data, problems],
  );

const pinnedTargets = (modes: Modes) =>
  new Set([...modes].filter(([, mode]) => mode === "pinned").map(([target]) => target));

const panelHeading = (commit: string | undefined) => (
  <div className="flex flex-wrap items-center gap-2">
    <h2 className="text-[16px] font-bold">Test</h2>
    <TestAgainst commit={commit} />
  </div>
);
