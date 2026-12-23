import type { Call } from "./trace.js";

interface Props {
  readonly path: readonly Call[];
  /** In an interrupted run, the calls still open when it was cut off. */
  readonly open: readonly Call[];
  readonly completed: readonly Call[];
  readonly onSelect: (id: string) => void;
}

const plural = (count: number, one: string, many: string) => String(count) + " " + (count === 1 ? one : many);

/**
 * What a failed run needs read first: where its failure began, and each host or connection call that completed for
 * real below a failed call, whose effect may already have happened. An interrupted run names no origin, since the
 * interruption ended it, but the calls still open then. Nothing for a run that did not fail.
 */
export function FailureSummary({ path, open, completed, onSelect }: Props) {
  const origin = path.at(-1);
  if (!origin && open.length === 0) return null;
  const link = (call: Call) => (
    <button
      key={call.id}
      className="link"
      onClick={() => {
        onSelect(call.id);
      }}
    >
      {call.name}
    </button>
  );
  return (
    <div className="failure-summary" role="status">
      {origin ? (
        <p>
          <span aria-hidden="true">✗</span> The failure began at {link(origin)}
          {origin.error && <span className="code-name">{origin.error}</span>}
        </p>
      ) : (
        <p>
          <span aria-hidden="true">!</span> The run was interrupted while{" "}
          {plural(open.length, "call was", "calls were")} open: {open.map(link)}
        </p>
      )}
      {completed.length > 0 && (
        <p className="completed-list">
          {plural(completed.length, "call", "calls")} to a host or connection completed before the failure, so{" "}
          {completed.length === 1 ? "its effect" : "their effects"} may have happened: {completed.map(link)}
        </p>
      )}
    </div>
  );
}
