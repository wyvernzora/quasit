import type { Answer } from "./answers.js";
import { type Route, runHash } from "./route.js";
import { RunListPane } from "./run-list-pane.js";
import { RunScreen } from "./run-screen.js";
import { RunsList } from "./runs-list.js";
import type { Workflow } from "./settings.js";

interface Props {
  /** Whether the view is shown, which is when its list refreshes. */
  readonly active: boolean;
  readonly at: Route;
  /** The workflows of the settings document, for the list's Workflow filter. */
  readonly workflows: readonly Workflow[];
  readonly onAnswer: (target: string, answer: Answer) => void;
}

/**
 * The runs list, which stays mounted under a run so that it keeps its filters and period, and a run in three panes,
 * each scrolled on its own: past runs, the run's call tree, and the selected call.
 */
export function RunsView({ active, at, workflows, onAnswer }: Props) {
  const { runId, invocationId } = at;
  return (
    <>
      <div hidden={runId !== undefined}>
        <RunsList active={active && runId === undefined} workflow={at.workflow} workflows={workflows} />
      </div>
      {runId !== undefined && (
        <div className="view runs">
          <div className="run-panes">
            <RunListPane
              active={active}
              selected={runId}
              workflow={at.workflow}
              onOpen={id => {
                location.hash = runHash(id);
              }}
            />
            <RunScreen key={runId} runId={runId} invocationId={invocationId} onAnswer={onAnswer} />
          </div>
        </div>
      )}
    </>
  );
}
