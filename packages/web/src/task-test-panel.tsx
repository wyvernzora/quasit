import { useMemo, useState } from "react";

import { callPaths } from "./call-paths.js";
import type { ReadState } from "./code-view.js";
import { Chip } from "./chip.js";
import { cn } from "./components/ui/utils.js";
import { errorId, fieldId } from "./field-id.js";
import { control, FieldError, invalid } from "./form-controls.js";
import type { ContractsAnswer } from "./may-call.js";
import type { Problem } from "./settings.js";
import type { TaskEntry } from "./tasks.js";
import { TestCallRows } from "./test-call-rows.js";
import { TestFooter } from "./test-footer.js";
import { modeCounts } from "./test-modes.js";
import { againstText } from "./test-outcome.js";
import { TestResults } from "./test-results.js";
import { readStatus, type ReadStatus, testPlan } from "./test-run.js";
import { refusalText, startTest, useTests } from "./test-store.js";
import { useTestPlan } from "./use-test-plan.js";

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
 * the tests run since the page was loaded. Ctrl or ⌘ Enter anywhere in it does what the button does.
 */
export function TaskTestPanel({ task, tasks, commit, contracts, check, problems, errors, shown }: Props) {
  const { input, modes, mocks, setInput, setMode, setMock } = useTestPlan(task.name);
  const { tests, starting } = useTests(task.name);
  const [refusal, setRefusal] = useState<string>();
  // The paths change only with what they are read from, not with each key typed into the input.
  const paths = useMemo(
    () => contracts.data && callPaths(task, tasks, contracts.data, problems),
    [task, tasks, contracts.data, problems],
  );
  const rows = paths?.rows;
  const plan = testPlan({
    ...{ task: task.name, rows: rows ?? [], modes, mocks, input, errors, starting, check },
    contracts: readStatus(contracts),
  });
  const run = () => {
    if (plan.disabled || plan.body === undefined) return;
    setRefusal(undefined);
    void startTest(task.name, plan.body).then(outcome => {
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
        <div className="flex flex-col gap-1">
          <label htmlFor={fieldId("test-input")} className="font-semibold">
            Input
          </label>
          <textarea
            {...invalid("test-input", plan.inputError)}
            rows={Math.min(14, input.split("\n").length + 1)}
            spellCheck={false}
            className={cn(control, "resize-y p-2 font-mono text-[12px] leading-[18px] whitespace-pre")}
            value={input}
            onChange={event => {
              setInput(event.target.value);
            }}
          />
          {plan.inputError !== undefined && <FieldError id={errorId("test-input")}>{plan.inputError}</FieldError>}
        </div>
        <TestCallRows {...{ paths, contracts, modes, mocks, setMode, setMock }} mockErrors={plan.mockErrors} />
        <TestFooter plan={plan} counts={modeCounts(rows ?? [], modes)} refusal={refusal} onRun={run} />
        {tests.length > 0 && <TestResults tests={tests} shown={shown} />}
      </div>
    </aside>
  );
}
