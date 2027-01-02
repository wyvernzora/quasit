import { ConsoleButton } from "../controls/button.js";
import { Note, PanelTitle } from "../controls/panel.js";

import { rowCeiling } from "./pages.js";
import { RunTable } from "./table.js";
import type { RunList } from "./use-list.js";

interface Props {
  /** The heading over the table, when the screen gives it one. */
  readonly title?: string;
  readonly list: RunList;
  /** What the note says when there is no run, in place of the filters' words. */
  readonly none?: { readonly title: string; readonly text: string };
}

const noMatch = {
  title: "No runs match these filters",
  text: "Change a filter, or wait for an automation to start one.",
};

const noneSoFar = { title: "None of the newest runs match", text: "An older one can." };

function runsShown({ runs, error }: RunList, none: NonNullable<Props["none"]>) {
  if (runs === undefined) {
    return error === undefined && <p className="text-muted-foreground">Reading the runs…</p>;
  }
  return runs.length === 0 ? <Note title={none.title}>{none.text}</Note> : <RunTable runs={runs} />;
}

function moreRuns({ runs, isLooking, more }: RunList) {
  return runs !== undefined && runs.length >= rowCeiling ? (
    <p className="text-ink-2">These are the newest {rowCeiling} runs. Narrow the filters to see older ones.</p>
  ) : (
    <p className="flex flex-wrap items-center gap-2.5 text-ink-2">
      <ConsoleButton onClick={more}>Show older runs</ConsoleButton>
      <span role="status">{isLooking ? "Looking at older runs…" : "Runs older than these were not looked at."}</span>
    </p>
  );
}

/**
 * A list of runs under its heading: the run table, or when no run matches, the design's note in its place, and while
 * there can be older runs a button that looks for them, or once the list holds as many as it shows, a line saying to
 * narrow the filters.
 */
export function RunListSection({ title, list, none = noMatch }: Props) {
  const { error, next } = list;
  const hasMore = next !== undefined;
  return (
    <section aria-label={title ?? "Runs"} className="flex flex-col gap-2">
      {title && <PanelTitle>{title}</PanelTitle>}
      {error !== undefined && <p className="text-bad">The runs could not be read: {error}</p>}
      {runsShown(list, hasMore ? noneSoFar : none)}
      {hasMore && moreRuns(list)}
    </section>
  );
}
