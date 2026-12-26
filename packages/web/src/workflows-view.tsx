import { useEffect, useState } from "react";

import { describe, get, put } from "./api.js";
import { otherProblems, type SettingsAnswer, switchBody } from "./settings.js";
import { WorkflowTable } from "./workflow-table.js";
import {
  mayRead,
  read,
  reading,
  rereads,
  type WorkflowsState,
  type WriteOutcome,
  writing,
  written,
} from "./workflows-state.js";

interface Props {
  /** Whether the view is shown: opening it reads the document. */
  readonly active: boolean;
}

/**
 * The workflows of the settings document with a switch for each, and what the server reports it cannot run. The
 * document is read when the view is opened and on Reload, never on a timer.
 */
export function WorkflowsView({ active }: Props) {
  const [state, setState] = useState<WorkflowsState>({});
  const load = () => {
    get<SettingsAnswer>("/settings").then(
      answer => {
        setState(previous => read(previous, { answer }));
      },
      (error: unknown) => {
        setState(previous => read(previous, { error: describe(error) }));
      },
    );
  };
  // `state` is this render's, so a reopen while a request is in flight starts none.
  const reload = () => {
    if (!mayRead(state)) return;
    setState(reading);
    load();
  };
  useEffect(() => {
    if (active) reload();
  }, [active]);
  const toggle = (answer: SettingsAnswer, id: string, enabled: boolean) => {
    if (!mayRead(state)) return;
    setState(writing);
    const settled = (outcome: WriteOutcome) => {
      setState(previous => written(previous, id, outcome));
      if (rereads(outcome)) load();
    };
    put<SettingsAnswer>("/settings", switchBody(answer, id, enabled)).then(
      stored => {
        settled({ answer: stored });
      },
      (error: unknown) => {
        settled({ error });
      },
    );
  };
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
