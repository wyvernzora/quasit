import { JsonView } from "./json-view.js";
import { type PayloadState, stateLabel } from "./payload-state.js";

/** A call's input or output in one of its four states, each labelled and styled apart from the others. */
export function PayloadView({ state }: { state: PayloadState }) {
  return (
    <div className={"payload " + state.kind}>
      <p className={"state " + state.kind}>{stateLabel(state)}</p>
      {state.kind === "value" && <JsonView value={state.value} hidden={state.hidden} />}
    </div>
  );
}
