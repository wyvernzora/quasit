import { failurePath } from "./failure.js";
import { PayloadView } from "./payload-view.js";
import { outputState } from "./payload-state.js";
import type { Call } from "./trace.js";

interface Props {
  readonly call: Call;
  readonly onSelect: (id: string) => void;
}

/**
 * A failed or cancelled call's failure: its code, the message its tool reported when the trace kept one, and the call
 * below it where the failure began, when that is another call.
 */
export function FailureView({ call, onSelect }: Props) {
  const origin = failurePath([call]).at(-1);
  return (
    <div className="failure">
      <PayloadView state={outputState(call)} />
      <p>
        Code:{" "}
        {call.error ? (
          <span className="code-name">{call.error}</span>
        ) : (
          <span className="state absent">not recorded</span>
        )}
      </p>
      {call.errorText === undefined ? (
        <p className="state absent">
          No message recorded: the trace keeps one only for a host tool&apos;s error, when the capture policy approves
          that tool&apos;s whole output.
        </p>
      ) : (
        <pre className="error">{call.errorText}</pre>
      )}
      {origin && origin !== call && (
        <p>
          The failure began below, at{" "}
          <button
            className="link"
            onClick={() => {
              onSelect(origin.id);
            }}
          >
            {origin.name}
          </button>
          {origin.error && <span className="code-name">{origin.error}</span>}
        </p>
      )}
    </div>
  );
}
