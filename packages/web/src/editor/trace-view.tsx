import { useState } from "react";

import { get, type RunAnswer } from "../api/client.js";
import { named } from "../api/paths.js";
import { usePoll } from "../reads/hooks.js";
import { type Call, callTree } from "../trace/call-tree.js";

import { CallDetail } from "./call-detail.js";
import type { Answer } from "./answers.js";

interface Props {
  readonly runId: string;
  readonly onAnswer: (target: string, answer: Answer) => void;
}

const duration = (call: Call) => (call.durationMs === undefined ? "" : String(call.durationMs) + " ms");

interface RowProps {
  readonly call: Call;
  readonly selected: string | undefined;
  readonly onSelect: (id: string) => void;
}

/** A call and, nested below it, the calls it made. */
function CallRow({ call, selected, onSelect }: RowProps) {
  return (
    <li>
      <button
        className={call.id === selected ? "call selected" : "call"}
        onClick={() => {
          onSelect(call.id);
        }}
      >
        <span className="target">{call.name}</span> <span className="driver">{call.driver}</span>{" "}
        <span className={"status " + call.status}>{call.status}</span> {duration(call)}
        {call.mode && <span className={"mode " + call.mode}>{call.mode}</span>}
      </button>
      {call.children.length > 0 && (
        <ul>
          {call.children.map(child => (
            <CallRow key={child.id} call={child} selected={selected} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** A run's trace as a tree of calls, refreshed while the run is running. Reading it starts nothing. */
export function TraceView({ runId, onAnswer }: Props) {
  const [running, setRunning] = useState(true);
  const trace = usePoll(() => get<RunAnswer>(named("/runs/", runId)), 2000, running, runId);
  const [selected, setSelected] = useState<string>();
  const status = trace.data?.run.status;
  if (status !== undefined && (status === "running") !== running) {
    setRunning(status === "running");
  }
  if (!trace.data) {
    return <p className={trace.error ? "error" : ""}>{trace.error ?? "Loading the run"}</p>;
  }
  const { run, events } = trace.data;
  const calls = callTree(events, run.status);
  const find = (list: readonly Call[]): Call | undefined =>
    list.map(call => (call.id === selected ? call : find(call.children))).find(Boolean);
  const call = find(calls);
  const ended = events.find(event => event.type === "ended");
  return (
    <div className="trace">
      <h2>
        {run.task} <span className={"status " + run.status}>{run.status}</span>
      </h2>
      <p className="meta">
        {run.runId} · {new Date(run.startedAt).toLocaleString()}
        {run.commit && " · commit " + run.commit.slice(0, 12)}
        {run.test && " · test run"}
        {run.overlayDigest && " · overlay " + run.overlayDigest.slice(0, 12)}
        {ended?.error && " · " + ended.error}
      </p>
      <ul className="calls">
        {calls.map(root => (
          <CallRow key={root.id} call={root} selected={selected} onSelect={setSelected} />
        ))}
      </ul>
      {call && <CallDetail run={run} call={call} onAnswer={onAnswer} />}
    </div>
  );
}
