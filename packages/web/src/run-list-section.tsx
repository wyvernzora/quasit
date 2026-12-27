import type { RunSummary } from "./api.js";
import { ConsoleButton } from "./console-button.js";
import { Note, PanelTitle } from "./panel.js";
import { RunTable } from "./run-table.js";

interface Props {
  /** The heading over the table, when the screen gives it one. */
  readonly title?: string;
  readonly runs: readonly RunSummary[] | undefined;
  readonly error: string | undefined;
  /** Whether an older page follows, which "Show older runs" loads. */
  readonly more: boolean;
  readonly onMore: () => void;
}

/**
 * A list of runs under its heading: the run table, or when no run matches, the design's note in its place, and while
 * the server has older runs a button that loads the next page below.
 */
export function RunListSection({ title, runs, error, more, onMore }: Props) {
  return (
    <section aria-label={title ?? "Runs"} className="flex flex-col gap-2">
      {title && <PanelTitle>{title}</PanelTitle>}
      {error !== undefined && <p className="text-bad">The runs could not be read: {error}</p>}
      {runs === undefined ? (
        error === undefined && <p className="text-muted-foreground">Reading the runs…</p>
      ) : runs.length === 0 ? (
        <Note title="No runs match these filters">Change a filter, or wait for a workflow to start one.</Note>
      ) : (
        <RunTable runs={runs} />
      )}
      {more && (
        <ConsoleButton className="self-start" onClick={onMore}>
          Show older runs
        </ConsoleButton>
      )}
    </section>
  );
}
