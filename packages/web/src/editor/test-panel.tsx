import { useState } from "react";

import { describe, post } from "../api/client.js";

import type { Answer } from "./answers.js";
import type { Sent } from "./overlay.js";
import { runBody } from "./requests.js";
import { TraceView } from "./trace-view.js";

/** What the panel holds as typed: the input and the answers as JSON text, and one live target per line. */
export interface TestPlan {
  readonly input: string;
  readonly live: string;
  readonly answers: string;
}

export const emptyPlan: TestPlan = { input: "{}", live: "", answers: "{}" };

interface Props {
  readonly task: string | undefined;
  readonly plan: TestPlan;
  readonly setPlan: (plan: TestPlan) => void;
  readonly overlay: Sent | undefined;
  readonly blocked: string | undefined;
  readonly onAnswer: (target: string, answer: Answer) => void;
}

/**
 * Start a test run of a task, with the overlay when there is one, and show its trace. Nothing is live unless typed into
 * the live box. The last few test runs of the session stay listed.
 */
export function TestPanel({ task, plan, setPlan, overlay, blocked, onAnswer }: Props) {
  const [typed, setTyped] = useState<{ for?: string | undefined; name: string }>({ name: "" });
  const [runs, setRuns] = useState<{ runId: string; task: string }[]>([]);
  const [shown, setShown] = useState<string>();
  const [error, setError] = useState<string>();
  const name = typed.for === task ? typed.name : (task ?? "");
  const field = (key: keyof TestPlan) => ({
    value: plan[key],
    onChange: (event: { target: { value: string } }) => {
      setPlan({ ...plan, [key]: event.target.value });
    },
  });
  const run = async () => {
    setError(undefined);
    try {
      const { runId } = await post<{ runId: string }>("/runs", runBody(name, plan, overlay));
      setRuns(listed => [{ runId, task: name }, ...listed].slice(0, 5));
      setShown(runId);
    } catch (failure) {
      setError(describe(failure));
    }
  };
  return (
    <section className="test">
      <h3>Test run</h3>
      <label>
        Task{" "}
        <input
          value={name}
          onChange={event => {
            setTyped({ for: task, name: event.target.value });
          }}
        />
      </label>
      <label>
        Input (JSON)
        <textarea rows={4} {...field("input")} />
      </label>
      <label>
        Live targets, one per line
        <textarea rows={2} {...field("live")} />
      </label>
      <label>
        Answers (JSON, by target)
        <textarea rows={6} {...field("answers")} />
      </label>
      <button onClick={() => void run()} disabled={!name || blocked !== undefined}>
        {overlay ? "Run with changes" : "Run"}
      </button>
      {error && <p className="error">{error}</p>}
      <ul className="session">
        {runs.map(entry => (
          <li key={entry.runId}>
            <button
              className={entry.runId === shown ? "selected" : ""}
              onClick={() => {
                setShown(entry.runId);
              }}
            >
              {entry.task} {entry.runId.slice(0, 8)}
            </button>
          </li>
        ))}
      </ul>
      {shown && <TraceView key={shown} runId={shown} onAnswer={onAnswer} />}
    </section>
  );
}
