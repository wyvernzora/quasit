import { useMemo, useState } from "react";

import { callPaths } from "./call-paths.js";
import type { ReadState } from "./code-view.js";
import { Chip } from "./chip.js";
import type { ContractsAnswer } from "./may-call.js";
import type { Problem } from "./settings.js";
import type { TaskEntry } from "./tasks.js";
import { TestCallRows } from "./test-call-rows.js";
import { TestFooter } from "./test-footer.js";
import { TestInput } from "./test-input.js";
import { modeCounts } from "./test-modes.js";
import { TestOffer } from "./test-offer.js";
import { againstText } from "./test-outcome.js";
import { offerable } from "./test-pins.js";
import { TestResults } from "./test-results.js";
import { readStatus, type ReadStatus, testPlan } from "./test-run.js";
import { refusalText, startTest, useTests } from "./test-store.js";
import { useTestPlan } from "./use-test-plan.js";
import { useTestSource } from "./use-test-source.js";

interface Props {
  readonly task: TaskEntry;
  readonly tasks: readonly TaskEntry[];
  readonly commit: string | undefined;
  readonly contracts: ReadState<ContractsAnswer>;
  /** Where the check stands, none for a task without a path, which is not checked. */
  readonly check: ReadStatus | undefined;
  readonly problems: readonly Problem[];
  /** How many errors the Problems strip shows, which keep the tests from running. */
  readonly errors: number;
  readonly shown: boolean;
}

/**
 * The test panel of a task's Code tab: the typed input, a mode for each target the run can call, the run button and
 * the tests run since the page was loaded, and when it was opened from a run, that run's answers to pin. Ctrl or ⌘
 * Enter anywhere in it does what the button does.
 */
export function TaskTestPanel({ task, tasks, commit, contracts, check, problems, errors, shown }: Props) {
  const { input, modes, mocks, pins, pin, unpin, takeRun, setInput, setMode, setMock } = useTestPlan(task.name);
  const { source, recorded, read, status, waiting } = useTestSource(task.name, takeRun);
  const { tests, starting } = useTests(task.name);
  const [refusal, setRefusal] = useState<string>();
  // The paths change only with what they are read from, not with each key typed into the input.
  const paths = useMemo(
    () => contracts.data && callPaths(task, tasks, contracts.data, problems),
    [task, tasks, contracts.data, problems],
  );
  const rows = paths?.rows;
  const plan = testPlan({
    ...{ task: task.name, rows: rows ?? [], modes, mocks, input, errors, starting, check, recorded },
    ...{ contracts: readStatus(contracts), source: waiting },
  });
  const pinned = new Set([...modes].filter(([, mode]) => mode === "pinned").map(([target]) => target));
  const run = () => {
    if (plan.disabled || plan.body === undefined) return;
    setRefusal(undefined);
    void startTest(task.name, plan.body, pinned).then(outcome => {
      if (outcome && "error" in outcome) setRefusal(refusalText(outcome.error, task.name));
    });
  };
  return (
    <aside
      aria-label="Test panel"
      className="min-h-0 overflow-auto border-l border-border bg-muted"
      onKeyDown={event => {
        if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey)) return;
        event.preventDefault();
        // A held key repeats; it starts one test, not one for each repeat answered before the next.
        if (!event.repeat) run();
      }}
    >
      <div className="flex flex-col gap-3 px-3.5 pt-3 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[16px] font-bold">Test</h2>
          <Chip>against {againstText(commit)}</Chip>
        </div>
        <TestInput task={task.name} {...{ source, input, setInput, unpin, shown }} error={plan.inputError} />
        <TestCallRows
          {...{ paths, contracts, modes, mocks, setMode, setMock, recorded, pin }}
          runId={source?.runId}
          mockErrors={plan.mockErrors}
        >
          {source && (
            <TestOffer
              runId={source.runId}
              targets={offerable(rows ?? [], recorded, pins)}
              reading={status === "reading"}
              error={read.error}
              onRetry={read.reload}
              onPin={pin}
            />
          )}
        </TestCallRows>
        <TestFooter plan={plan} counts={modeCounts(rows ?? [], modes, recorded)} refusal={refusal} onRun={run} />
        {tests.length > 0 && <TestResults tests={tests} shown={shown} />}
      </div>
    </aside>
  );
}
