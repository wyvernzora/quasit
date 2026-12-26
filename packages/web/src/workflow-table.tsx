import { workflowRunsHash } from "./route.js";
import { rowStatus, type SettingsAnswer, triggerText, workflowProblem } from "./settings.js";
import type { WorkflowsState } from "./workflows-state.js";

interface Props {
  readonly answer: SettingsAnswer;
  readonly state: WorkflowsState;
  readonly onSwitch: (answer: SettingsAnswer, id: string, enabled: boolean) => void;
}

const glyphs = { on: "✓", off: "○", broken: "✗" };

/**
 * One row per workflow, in the document's order: its switch, what it runs and when, and the server's problem with it,
 * marked as an error in words as well as colour. Every switch is disabled while a request is in flight.
 */
export function WorkflowTable({ answer, state, onSwitch }: Props) {
  const { workflows } = answer.settings;
  if (workflows.length === 0) return <p className="note">No workflows in the settings.</p>;
  return (
    <table className="workflow-table">
      <thead>
        <tr>
          <th>On</th>
          <th>Workflow</th>
          <th>Task</th>
          <th>Trigger</th>
          <th>Input</th>
          <th>Runs</th>
        </tr>
      </thead>
      <tbody>
        {workflows.map((workflow, index) => {
          const problem = workflowProblem(answer.problems, index);
          const status = rowStatus(workflow, problem);
          const refused = state.refused?.id === workflow.id ? state.refused.message : undefined;
          return (
            <tr key={workflow.id} className={status}>
              <td>
                <input
                  type="checkbox"
                  role="switch"
                  aria-label={"Enabled: " + workflow.name}
                  checked={workflow.enabled}
                  disabled={state.busy !== undefined}
                  onChange={event => {
                    onSwitch(answer, workflow.id, event.target.checked);
                  }}
                />{" "}
                <span className={"status " + status}>
                  {glyphs[status]} {status}
                </span>
              </td>
              <td>
                {workflow.name}
                {problem && <p className="error">Broken: {problem.message}</p>}
                {refused && <p className="error">Not switched: {refused}</p>}
              </td>
              <td>
                <code>{workflow.task}</code>
              </td>
              <td>{triggerText(workflow.trigger)}</td>
              <td>{workflow.input && <code>{JSON.stringify(workflow.input)}</code>}</td>
              <td>
                <a href={workflowRunsHash(workflow.id)}>Runs</a>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
