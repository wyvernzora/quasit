import { otherProblems } from "./settings.js";
import type { SettingsStore } from "./use-settings.js";
import { WorkflowTable } from "./workflow-table.js";

/**
 * The workflows of the settings document with a switch for each, and what the server reports it cannot run. The
 * document is read when the view is opened and on Reload, never on a timer.
 */
export function WorkflowsView({ settings: { state, reload, toggle } }: { readonly settings: SettingsStore }) {
  const { answer, busy } = state;
  const others = answer ? otherProblems(answer.problems) : [];
  return (
    <section className="workflows">
      <h2>
        Workflows{" "}
        <button onClick={reload} disabled={busy !== undefined}>
          {busy === "reading" ? "Reading" : "Reload"}
        </button>
      </h2>
      {state.notice && <p className="note">{state.notice}</p>}
      {state.error && <p className="error">{state.error}</p>}
      {answer && <WorkflowTable answer={answer} state={state} onSwitch={toggle} />}
      {others.length > 0 && (
        <>
          <h3>Not running</h3>
          <ul className="problems">
            {others.map(problem => (
              <li key={problem.path + problem.code}>
                <span className="error">✗ Broken</span> <code>{problem.path}</code> {problem.message}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
