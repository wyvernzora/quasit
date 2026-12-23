import { useEffect, useState } from "react";

import type { Answer } from "./answers.js";
import { get, type RunAnswer, runPath } from "./api.js";
import { CallPane, firstOpen, type OpenSections } from "./call-pane.js";
import { CallTree } from "./call-tree.js";
import { ancestors, completedBeforeFailure, findCall, runFailure } from "./failure.js";
import { FailureSummary } from "./failure-summary.js";
import { usePoll } from "./hooks.js";
import { runHash } from "./route.js";
import { RunHeader } from "./run-header.js";
import { SourceView } from "./source-view.js";
import { type Call, callTree } from "./trace.js";
import { reveal } from "./tree-nav.js";
import { useSources } from "./use-sources.js";

interface Props {
  readonly runId: string;
  /** The call the URL selects, or none for the run's root. */
  readonly invocationId: string | undefined;
  readonly onAnswer: (target: string, answer: Answer) => void;
}

/**
 * One run's call tree and the detail of the selected call, refreshed while the run is running. A refresh keeps the
 * selection, which the URL holds, and the collapsed calls and open sections, which this screen holds for the run.
 * Reading starts nothing.
 */
export function RunScreen({ runId, invocationId, onAnswer }: Props) {
  const [running, setRunning] = useState(true);
  const trace = usePoll(() => get<RunAnswer>(runPath(runId)), 2000, running, runId);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<OpenSections>(firstOpen);
  const { sources, load } = useSources(runId);
  const status = trace.data?.run.status;
  if (status !== undefined && (status === "running") !== running) setRunning(status === "running");
  const calls = trace.data ? callTree(trace.data.events, trace.data.run.status) : [];
  const selected = invocationId ?? calls[0]?.id;
  const above = selected === undefined ? undefined : ancestors(calls, selected);
  useEffect(() => {
    if (above) setCollapsed(current => reveal(current, above));
    // Only a new selection opens the calls above it; collapsing one of them later is left alone.
  }, [selected, above === undefined]);
  if (!trace.data) {
    const text = trace.error ?? "Loading the run";
    return <section className={"pane tree" + (trace.error ? " error" : "")}>{text}</section>;
  }
  const { run } = trace.data;
  const { path, open: opened } = runFailure(calls, run.status);
  const completed = completedBeforeFailure(calls);
  const onPath = new Set(path.map(call => call.id));
  const marks = (call: Call) => ({
    onPath: onPath.has(call.id),
    origin: path.at(-1) === call,
    completed: completed.includes(call),
  });
  // Selecting a call shows it, even when it is selected already and only hidden, as a link to it may find it.
  const select = (id: string) => {
    setCollapsed(current => reveal(current, ancestors(calls, id) ?? []));
    location.hash = runHash(runId, id);
  };
  const call = selected === undefined ? undefined : findCall(calls, selected);
  return (
    <>
      <section className="pane tree" aria-label="Call tree">
        <RunHeader answer={trace.data} error={trace.error} />
        <FailureSummary path={path} open={opened} completed={completed} onSelect={select} />
        {calls.length === 0 && <p className="note">The run recorded no call.</p>}
        <CallTree {...{ calls, selected, collapsed, setCollapsed, marks }} onSelect={select} />
      </section>
      <section className="pane detail" aria-label="Call">
        {call ? (
          <CallPane
            {...{ run, call, open, setOpen, onAnswer }}
            incompleteTail={trace.data.incompleteTail === true}
            onSelect={select}
            source={
              <SourceView
                {...{ run, calls, call, sources, load }}
                open={open.source === true}
                onToggle={now => {
                  setOpen({ ...open, source: now });
                }}
              />
            }
          />
        ) : (
          selected !== undefined && <p className="note">The trace has no call {selected} yet.</p>
        )}
      </section>
    </>
  );
}
