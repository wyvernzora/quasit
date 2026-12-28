import type { RunSummary } from "../api/client.js";
import { ConsoleButton } from "../controls/button.js";
import { Note, PanelTitle } from "../controls/panel.js";

import { rowCeiling } from "./query.js";
import { RunTable } from "./table.js";

interface Props {
  /** The heading over the table, when the screen gives it one. */
  readonly title?: string;
  readonly runs: readonly RunSummary[] | undefined;
  readonly error: string | undefined;
  /** Whether older runs follow, which "Show older runs" adds below. */
  readonly more: boolean;
  readonly onMore: () => void;
  /** What the note says when there is no run, in place of the filters' words. */
  readonly none?: { readonly title: string; readonly text: string };
}

const noMatch = { title: "No runs match these filters", text: "Change a filter, or wait for a workflow to start one." };

function runsShown(runs: Props["runs"], error: string | undefined, none: NonNullable<Props["none"]>) {
  if (runs === undefined) {
    return error === undefined && <p className="text-muted-foreground">Reading the runs…</p>;
  }
  return runs.length === 0 ? <Note title={none.title}>{none.text}</Note> : <RunTable runs={runs} />;
}

function moreRuns(runs: Props["runs"], onMore: () => void) {
  return runs !== undefined && runs.length >= rowCeiling ? (
    <p className="text-ink-2">These are the newest {rowCeiling} runs. Narrow the filters to see older ones.</p>
  ) : (
    <ConsoleButton className="self-start" onClick={onMore}>
      Show older runs
    </ConsoleButton>
  );
}

/**
 * A list of runs under its heading: the run table, or when no run matches, the design's note in its place, and while
 * the server has older runs a button that shows more of them, or once the list holds as many as it shows, a line
 * saying to narrow the filters.
 */
export function RunListSection({ title, runs, error, more, onMore, none = noMatch }: Props) {
  return (
    <section aria-label={title ?? "Runs"} className="flex flex-col gap-2">
      {title && <PanelTitle>{title}</PanelTitle>}
      {error !== undefined && <p className="text-bad">The runs could not be read: {error}</p>}
      {runsShown(runs, error, none)}
      {more && moreRuns(runs, onMore)}
    </section>
  );
}
