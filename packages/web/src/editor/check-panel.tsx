import { useState } from "react";

import { describe, post } from "../api/client.js";
import type { CheckAnswer, Diagnostic } from "../api/check.js";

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
  const { state, check } = useCheckRun(overlay, onChecked);
  return (
    <section className="check">
      <h3>Check</h3>
      <button onClick={check} disabled={state.running === true || blocked !== undefined}>
        {state.running ? "Checking" : overlay ? "Check with changes" : "Check"}
      </button>
      {blocked && <p className="note">{blocked}</p>}
      {state.error && <p className="error">{state.error}</p>}
      {checked && checkSummary(checked)}
      <ul className="diagnostics">
        {checked?.diagnostics.map((diagnostic, index) => diagnosticItem(diagnostic, index, onOpen))}
      </ul>
    </section>
  );
}

/** That the check found no problems, and the tasks it could not reach. */
const checkSummary = (checked: CheckAnswer) => (
  <>
    {checked.ok && <p className="ok">No problems</p>}
    {checked.unreachable.length > 0 && <p className="note">Unreachable: {checked.unreachable.join(", ")}</p>}
  </>
);

/** Whether a check is running or why the last failed, and how to ask for one. */
function useCheckRun(overlay: Sent | undefined, onChecked: (answer: CheckAnswer) => void) {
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
  return { state, check };
}

const diagnosticItem = (diagnostic: Diagnostic, index: number, onOpen: (diagnostic: Diagnostic) => void) => (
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
);
