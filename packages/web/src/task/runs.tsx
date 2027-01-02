import { RunFilterBar } from "../runs/filter-bar.js";
import { RunListSection } from "../runs/list-section.js";
import type { RunFilters } from "../runs/query.js";
import type { RunList } from "../runs/use-list.js";
import { settings } from "../saved/settings.js";

interface Props {
  readonly filters: RunFilters;
  readonly onChange: (change: Partial<RunFilters>) => void;
  readonly list: RunList;
}

/** A task's Runs tab: the runs list's filters with the task locked, and the runs they let through, newest first. */
export function TaskRuns({ filters, onChange, list }: Props) {
  const automations = settings.useSnapshot().value?.automations ?? [];
  const choices = automations.map(({ automationId, name }) => ({ id: automationId, name }));
  return (
    <>
      <RunFilterBar filters={filters} onChange={onChange} automations={choices} />
      <RunListSection list={list} />
    </>
  );
}
