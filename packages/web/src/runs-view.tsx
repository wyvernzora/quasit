import type { Answer } from "./answers.js";
import { get, type RunSummary } from "./api.js";
import { usePoll } from "./hooks.js";
import { TraceView } from "./trace-view.js";

interface Props {
  /** Whether the view is shown, which is when its list refreshes. */
  readonly active: boolean;
  readonly runId?: string | undefined;
  readonly onAnswer: (target: string, answer: Answer) => void;
}

const time = (at: number) => new Date(at).toLocaleString();

/** Past runs, newest first and refreshed every few seconds, and the trace of the one selected. */
export function RunsView({ active, runId, onAnswer }: Props) {
  const runs = usePoll(() => get<{ runs: RunSummary[] }>("/runs?limit=100"), 3000, active, "runs");
  const open = (id: string) => {
    location.hash = "runs/" + encodeURIComponent(id);
  };
  return (
    <div className="columns">
      <section className="list">
        <h2>Runs</h2>
        {runs.error && <p className="error">{runs.error}</p>}
        <table>
          <thead>
            <tr>
              <th>Task</th>
              <th>Status</th>
              <th>Started</th>
              <th>Test</th>
              <th>Commit</th>
            </tr>
          </thead>
          <tbody>
            {runs.data?.runs.map(run => (
              <tr
                key={run.runId}
                className={run.runId === runId ? "selected" : ""}
                onClick={() => {
                  open(run.runId);
                }}
              >
                <td>{run.task}</td>
                <td className={"status " + run.status}>{run.status}</td>
                <td>{time(run.startedAt)}</td>
                <td>{run.test ? (run.overlayDigest ? "test, overlay" : "test") : ""}</td>
                <td>{run.commit?.slice(0, 12)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="detail">
        {runId ? <TraceView key={runId} runId={runId} onAnswer={onAnswer} /> : <p>Select a run to see its trace.</p>}
      </section>
    </div>
  );
}
