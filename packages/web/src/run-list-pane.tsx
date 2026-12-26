import { useEffect, useState } from "react";

import { get, type RunSummary } from "./api.js";
import { Status } from "./call-row.js";
import { usePoll } from "./hooks.js";
import { RunFilterFields } from "./run-filters.js";
import { cursor, listPath, matches, newer, noFilters, older, type Pages, type RunFilters } from "./run-list.js";

interface Props {
  /** Whether the view is shown, which is when the list refreshes. */
  readonly active: boolean;
  readonly selected: string | undefined;
  /** The workflow the route asks the list to show the runs of, which replaces the filters when it changes. */
  readonly workflow: string | undefined;
  readonly onOpen: (runId: string) => void;
}

const time = (at: number) => new Date(at).toLocaleString();

/** Past runs, newest first and refreshed every few seconds, narrowed by the filters, a page at a time. */
export function RunListPane({ active, selected, workflow, onOpen }: Props) {
  const [filters, setFilters] = useState<RunFilters>(noFilters);
  const [pages, setPages] = useState<Pages>([]);
  // Opening a run drops the workflow from the route and keeps the filter: only a route that names one sets it.
  useEffect(() => {
    if (workflow === undefined) return;
    setFilters({ ...noFilters, workflow });
    setPages([]);
  }, [workflow]);
  const path = listPath(filters, cursor(pages));
  const runs = usePoll(() => get<{ runs: RunSummary[]; next?: string }>(path), 3000, active, path);
  const next = runs.data?.next;
  const listed = runs.data?.runs.filter(run => matches(filters, run));
  return (
    <section className="pane list" aria-label="Runs">
      <h2>Runs</h2>
      <RunFilterFields
        filters={filters}
        onChange={change => {
          setFilters({ ...filters, ...change });
          setPages([]);
          if (change.workflow === "" && workflow !== undefined) location.hash = "#runs";
        }}
      />
      {runs.error && <p className="error">{runs.error}</p>}
      <ol className="run-list">
        {listed?.map(run => (
          <li key={run.runId} className={run.runId === selected ? "selected" : ""}>
            <button
              aria-current={run.runId === selected}
              onClick={() => {
                onOpen(run.runId);
              }}
            >
              <span className="run-task">{run.task}</span>
              <span className="run-facts">
                <Status status={run.status} /> <span>{time(run.startedAt)}</span>
                {run.test && <span className="mark">{run.overlayDigest ? "test, overlay" : "test"}</span>}
                {run.commit && <span className="commit">{run.commit.slice(0, 12)}</span>}
              </span>
            </button>
          </li>
        ))}
      </ol>
      {listed?.length === 0 && <p className="note">No runs match.</p>}
      <p className="actions">
        <button
          disabled={pages.length === 0}
          onClick={() => {
            setPages(newer(pages));
          }}
        >
          Newer
        </button>
        <button
          disabled={next === undefined}
          onClick={() => {
            setPages(older(pages, next));
          }}
        >
          Older
        </button>
      </p>
    </section>
  );
}
