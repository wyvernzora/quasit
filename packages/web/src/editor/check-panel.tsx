import { useState } from "react";

import { type CheckAnswer, describe, type Diagnostic, post } from "../api/client.js";

import type { Sent } from "./overlay.js";
import { checkBody } from "./requests.js";

interface Props {
  /** The overlay to check, or nothing to check the workspace as it is. */
  readonly overlay: Sent | undefined;
  /** Why a check cannot be asked for now, if it cannot. */
  readonly blocked: string | undefined;
  readonly checked: CheckAnswer | undefined;
  readonly onChecked: (answer: CheckAnswer) => void;
  readonly onOpen: (diagnostic: Diagnostic) => void;
}

const position = ({ line, column }: Diagnostic) =>
  line === undefined ? "" : ":" + String(line) + (column === undefined ? "" : ":" + String(column));

/** `POST /check` with the overlay, and what it found: each diagnostic opens its file at its line. */
export function CheckPanel({ overlay, blocked, checked, onChecked, onOpen }: Props) {
  const [state, setState] = useState<{ running?: boolean; error?: string }>({});
  const check = () => {
    setState({ running: true });
    post<CheckAnswer>("/check", checkBody(overlay)).then(
      answer => {
        setState({});
        onChecked(answer);
      },
      (error: unknown) => {
        setState({ error: describe(error) });
      },
    );
  };
  return (
    <section className="check">
      <h3>Check</h3>
      <button onClick={check} disabled={state.running === true || blocked !== undefined}>
        {state.running ? "Checking" : overlay ? "Check with changes" : "Check"}
      </button>
      {blocked && <p className="note">{blocked}</p>}
      {state.error && <p className="error">{state.error}</p>}
      {checked?.ok && <p className="ok">No problems</p>}
      {checked && checked.unreachable.length > 0 && (
        <p className="note">Unreachable: {checked.unreachable.join(", ")}</p>
      )}
      <ul className="diagnostics">
        {checked?.diagnostics.map((diagnostic, index) => (
          <li key={index}>
            <button
              onClick={() => {
                onOpen(diagnostic);
              }}
            >
              {diagnostic.file + position(diagnostic)} {diagnostic.code}
            </button>
            <pre>{diagnostic.message}</pre>
          </li>
        ))}
      </ul>
    </section>
  );
}
