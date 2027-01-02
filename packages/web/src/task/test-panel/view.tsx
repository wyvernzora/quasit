import { type KeyboardEvent, useEffect, useMemo, useRef } from "react";

import { Chip } from "../../controls/chip.js";
import { fieldId } from "../../controls/field-id.js";
import { isBeingSaved } from "../../draft/task-edits.js";
import { schemaIn } from "../../json/served-schema.js";
import { workspace } from "../../saved/workspace.js";
import { readTools, toolList } from "../grant-tool/tools.js";
import type { TaskView } from "../view.js";

import { callPaths } from "./call-paths.js";
import { TestCallRows } from "./call-rows.js";
import { TestFooter } from "./footer.js";
import { TestInput } from "./input.js";
import { TestModels } from "./models.js";
import { TestOffer } from "./offer.js";
import { useOutcomeInView } from "./outcome-in-view.js";
import { offerable } from "./pins.js";
import { standingFaults } from "./refused.js";
import { TestResults } from "./results.js";
import { testPlan, type Typed } from "./run.js";
import { settleSource, useSource } from "./source.js";
import { startTest } from "./start.js";
import { leavePanel, useTests } from "./store.js";
import { useTestPlan } from "./use-plan.js";

interface Props {
  readonly view: TaskView;
  /** Whether the Code tab is in view, which is when the panel reads. */
  readonly shown: boolean;
}

/**
 * The test panel of a task's Code tab: the typed input, a mode for each target the run can call, what the models may be
 * asked, the run button and the tests run since the page was loaded, and when it was opened from a run, the answers of
 * that to pin. Ctrl or ⌘ Enter in it does what the button does.
 */
export function TaskTestPanel({ view, shown }: Props) {
  const { taskId } = view.session.task;
  const planned = usePlanned(view);
  const { paths, panel, source, typed, plan } = planned;
  const started = useTests(taskId);
  const { tests } = started;
  const faults = standingFaults(started.refused, typed);
  useOpened(taskId, planned, shown);
  const run = useRun(taskId, planned);
  const targets = offerable(paths.rows, plan.recorded, panel.pins);
  const from = source?.run.name;
  return (
    <aside
      ref={useOutcomeInView(started)}
      aria-label="Test panel"
      // What is placed in it for a screen reader alone would make the page as high as all that scrolls in it.
      className="relative min-h-0 scroll-pb-36 border-border bg-muted @max-2xl:border-t @2xl:overflow-auto @2xl:border-l"
      onKeyDown={runOnKey(run)}
    >
      <div className="flex flex-col gap-3 px-3.5 pt-3 pb-4">
        {panelHeading}
        <TestInput
          {...{ taskId, source }}
          schema={schemaIn(view.values.inputSchemaText)}
          input={typed.input}
          setInput={panel.setInput}
          error={plan.inputError ?? faults.input}
        />
        <TestCallRows {...{ paths, panel, plan, from }} faults={faults.answers} linked={view.linked}>
          {from !== undefined && <TestOffer {...{ from, targets }} left={plan.left} onPin={panel.pin} />}
        </TestCallRows>
        <TestModels offers={plan.offers} isSaving={isBeingSaved(view.session.useSnapshot())} allow={panel.allow} />
        <TestFooter {...{ taskId, plan }} onRun={run} />
        {tests.length > 0 && <TestResults {...{ tests, shown }} versionId={view.linked.tasks.get(taskId)?.versionId} />}
      </div>
    </aside>
  );
}

/** What is typed in the panel, and the test that this makes of the task as it is typed. */
function usePlanned({ session, values, linked, faults: { found } }: TaskView) {
  const { taskId } = session.task;
  const panel = useTestPlan(taskId);
  const source = useSource(taskId);
  const isStarting = useTests(taskId).starting !== undefined;
  const tools = toolList.useSnapshot().value;
  const unbuilt = workspace.useSnapshot().value?.connections.unbuilt;
  // They change only with what they are read from, not with each key typed into the input.
  const paths = useMemo(
    () => callPaths({ taskId, tools: [...values.tools] }, { linked, tools, unbuilt: unbuilt ?? [] }),
    [taskId, values.tools, linked, tools, unbuilt],
  );
  const { input, modes, mocks, allowances } = panel;
  const typed: Typed = { input, modes, mocks, allowances, source: source?.run };
  const errors = found.state === "found" ? found.report.findings.length + found.report.omittedFindings : 0;
  const task = linked.tasks.get(taskId) ?? session.task;
  return { paths, panel, source, typed, plan: testPlan({ task, rows: paths.rows, typed, errors, isStarting }) };
}

type PlannedPanel = ReturnType<typeof usePlanned>;

/** What the panel does as it comes into view and goes. The field of its input has the focus as a run is taken. */
function useOpened(taskId: string, { panel, source, plan }: PlannedPanel, shown: boolean) {
  useEffect(
    () => () => {
      leavePanel(taskId);
    },
    [taskId],
  );
  useEffect(() => {
    if (shown) {
      void readTools();
    }
  }, [shown]);
  useEffect(() => {
    if (shown && source?.isNew) {
      panel.take(source.run, plan.recorded);
      document.getElementById(fieldId("test-input"))?.focus();
      settleSource(taskId, { isNew: false });
    }
  }, [shown, source]);
}

/** What the run button does. What is typed until the test starts counts too, so that is read when it is needed. */
function useRun(taskId: string, { typed, plan }: PlannedPanel) {
  const latest = useRef(typed);
  latest.current = typed;
  return () => {
    if (!plan.disabled) {
      const writes = new Set(plan.writes.map(({ id }) => id));
      void startTest({ taskId, typed: () => latest.current, writes });
    }
  };
}

const panelHeading = (
  <div className="flex flex-wrap items-center gap-2">
    <h2 className="text-[16px] font-bold">Test</h2>
    <Chip tone="draft">against the draft</Chip>
  </div>
);

/** Ctrl or ⌘ Enter does what the run button does, except in a form, which it submits. */
export const runOnKey = (run: () => void) => (event: KeyboardEvent) => {
  const isShortcut = event.key === "Enter" && (event.ctrlKey || event.metaKey);
  if (!isShortcut || (event.target as Element).closest("form")) {
    return;
  }
  event.preventDefault();
  // A held key repeats; it starts one test, not one for each repeat answered before the next.
  if (!event.repeat) {
    run();
  }
};
