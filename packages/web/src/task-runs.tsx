import { RunFilterBar } from "./run-filter-bar.js";
import { RunListSection } from "./run-list-section.js";
import type { RunFilters } from "./run-query.js";
import type { RunList } from "./use-run-list.js";

interface Props {
  readonly filters: RunFilters;
  readonly onChange: (change: Partial<RunFilters>) => void;
  readonly list: RunList;
  readonly workflows: readonly { readonly id: string; readonly name: string }[];
}

/** A task's Runs tab: the runs list's filters with the task locked, and the runs they let through, newest first. */
export function TaskRuns({ filters, onChange, list, workflows }: Props) {
  return (
    <>
      <RunFilterBar filters={filters} onChange={onChange} workflows={workflows} />
      <RunListSection runs={list.runs} error={list.error} more={list.next !== undefined} onMore={list.more} />
    </>
  );
}
