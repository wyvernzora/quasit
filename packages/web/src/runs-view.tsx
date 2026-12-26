import type { Answer } from "./answers.js";
import { type Route, runHash } from "./route.js";
import { RunListPane } from "./run-list-pane.js";
import { RunScreen } from "./run-screen.js";

interface Props {
  /** Whether the view is shown, which is when its list refreshes. */
  readonly active: boolean;
  readonly at: Route;
  readonly onAnswer: (target: string, answer: Answer) => void;
}

/** Three panes, each scrolled on its own: past runs, the selected run's call tree, and the selected call. */
export function RunsView({ active, at, onAnswer }: Props) {
  const { runId, invocationId } = at;
  return (
    <div className="run-panes">
      <RunListPane
        active={active}
        selected={runId}
        workflow={at.workflow}
        onOpen={id => {
          location.hash = runHash(id);
        }}
      />
      {runId ? (
        <RunScreen key={runId} runId={runId} invocationId={invocationId} onAnswer={onAnswer} />
      ) : (
        <>
          <section className="pane tree">
            <p>Select a run to see its calls.</p>
          </section>
          <section className="pane detail" />
        </>
      )}
    </div>
  );
}
