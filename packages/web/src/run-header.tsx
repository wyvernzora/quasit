import type { RunAnswer } from "./api.js";
import { Status } from "./call-row.js";

/** A run's task, status, ID, start, commit and test marks, and a warning when the end of its trace may be missing. */
export function RunHeader({ answer, error }: { answer: RunAnswer; error: string | undefined }) {
  const { run, events, incompleteTail } = answer;
  const ended = events.find(event => event.type === "ended");
  return (
    <>
      <h2>
        {run.task} <Status status={run.status} />
      </h2>
      <p className="meta">
        {run.runId} · {new Date(run.startedAt).toLocaleString()}
        {run.commit && " · commit " + run.commit.slice(0, 12)}
        {run.test && " · test run"}
        {run.overlayDigest && " · overlay " + run.overlayDigest.slice(0, 12)}
        {ended?.error && " · " + ended.error}
      </p>
      {incompleteTail && (
        <p className="error">
          The end of this trace may be missing: the run store reports a partial write, so calls, messages and usage
          recorded last may not be shown.
        </p>
      )}
      {error && <p className="error">{error}</p>}
    </>
  );
}
