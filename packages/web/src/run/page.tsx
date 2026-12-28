import { useState } from "react";

import { get, type RunAnswer } from "../api/client.js";
import { runPath } from "../api/paths.js";
import { writeBanner } from "../trace/call-facts.js";
import { findCall, runError } from "../trace/failure.js";
import { usePoll } from "../reads/hooks.js";
import { Icon } from "../controls/icon.js";
import { Page, PageHeader } from "../controls/page-header.js";
import { runHash } from "../routes/hashes.js";
import { shortRun } from "../runs/words.js";
import { callTree } from "../trace/call-tree.js";

import { runAgain } from "./again.js";
import { RunPageHeader } from "./header.js";
import { CallsPanel } from "./calls-panel.js";
import { CallPanel } from "./call-panel.js";
import { useSources } from "./use-sources.js";

interface Props {
  readonly runId: string;
  /** The call the address selects, or none for the run's root. */
  readonly invocationId: string | undefined;
}

/** Interval of a running run's refresh, as a run's page has always refreshed. */
export const runRefreshMs = 2000;

/**
 * One run's page: its header, the banner over a failed run that a write completed in, the tree of its calls and the
 * selected call. A running run is read again every two seconds; the selection is part of the address, so it holds.
 * Reading starts nothing.
 */
export function RunPage({ runId, invocationId }: Props) {
  const [running, setRunning] = useState(true);
  const trace = usePoll(() => get<RunAnswer>(runPath(runId)), runRefreshMs, running, runId);
  const { sources, load } = useSources(runId);
  const status = trace.data?.run.status;
  if (status !== undefined && (status === "running") !== running) {
    setRunning(status === "running");
  }
  if (!trace.data) {
    return (
      <Page label={"Run " + shortRun(runId)}>
        <PageHeader
          crumbs={[{ label: "Runs", href: "#runs" }, { label: shortRun(runId) }]}
          title={"Run " + shortRun(runId)}
        />
        <p className={trace.error ? "text-bad" : "text-muted-foreground"}>{trace.error ?? "Reading the run…"}</p>
      </Page>
    );
  }
  const { run, events, incompleteTail } = trace.data;
  const calls = callTree(events, run.status);
  const root = calls[0];
  const call = (invocationId === undefined ? undefined : findCall(calls, invocationId)) ?? root;
  const banner = writeBanner(calls, run.status);
  const error = runError(events, calls);
  return (
    <Page label={"Run " + shortRun(runId)}>
      <RunPageHeader run={run} input={root?.input} />
      {trace.error && <p className="text-bad">{trace.error}</p>}
      {error !== undefined && (
        <div className="flex items-start gap-1.5 font-semibold text-bad">
          <Icon name="failed" className="mt-0.5" />
          <span>The run ended with {error} before its first call.</span>
        </div>
      )}
      {banner && (
        <div className="flex items-start gap-2.5 rounded-lg border-[1.5px] border-bad bg-bad-fill px-3.5 py-2.5 text-bad-ink">
          <Icon name="write" className="mt-0.5" />
          <strong>{banner}</strong>
        </div>
      )}
      <div className="grid grid-cols-[minmax(400px,1fr)_minmax(0,1.2fr)] items-start gap-3.5">
        <CallsPanel
          calls={calls}
          selected={call?.id}
          note={runAgain(run, root?.input).note}
          onSelect={id => {
            location.hash = runHash(runId, id);
          }}
        />
        {call && root && <CallPanel {...{ run, call, root, sources, load }} incompleteTail={incompleteTail === true} />}
      </div>
    </Page>
  );
}
