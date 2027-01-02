import { useEffect, useState } from "react";

import { Page, PageHeader } from "../controls/page-header.js";
import { live } from "../saved/members.js";
import { settings } from "../saved/settings.js";

import { RunFilterBar } from "./filter-bar.js";
import { RunListSection } from "./list-section.js";
import { anyRun, type RunFilters } from "./query.js";
import { useRunList } from "./use-list.js";

interface Props {
  /** Whether the list is shown, which is when it refreshes. */
  readonly active: boolean;
  /** The automation the address narrows the list to, which replaces the filters when it changes. */
  readonly automation: string | undefined;
  /** The status the address narrows the list to, which replaces the filters when it changes. */
  readonly status: RunFilters["status"] | undefined;
}

function useRunFilters(automation: string | undefined, status: Props["status"]) {
  const [filters, setFilters] = useState<RunFilters>(anyRun);
  const named = automation !== undefined || status !== undefined;
  useEffect(() => {
    if (named) {
      setFilters({
        ...anyRun,
        ...(automation !== undefined && { automation }),
        ...(status !== undefined && { status }),
      });
    }
  }, [automation, status]);
  const change = (next: Partial<RunFilters>) => {
    setFilters({ ...filters, ...next });
    // Once changed, the filters are no longer the runs the address named, so naming them again applies.
    if (named) {
      location.hash = "#runs";
    }
  };
  return { filters, change };
}

/** What the filters offer to choose from: the live tasks, and the automations of the live settings. */
function useFilterChoices() {
  const tasks = live.useSnapshot().value?.tasks.values() ?? [];
  const automations = settings.useSnapshot().value?.automations ?? [];
  return {
    tasks: [...tasks]
      .map(({ taskId, name }) => ({ id: taskId, name }))
      .toSorted((one, other) => (one.name < other.name ? -1 : 1)),
    automations: automations.map(({ automationId, name }) => ({ id: automationId, name })),
  };
}

/**
 * The runs screen: the filters, and the runs they let through, newest first. The list is read again every few seconds
 * while the screen is shown. Opening a run runs nothing.
 */
export function RunsList({ active, automation, status }: Props) {
  const { filters, change } = useRunFilters(automation, status);
  const list = useRunList(filters, active);
  return (
    <Page label="Runs">
      <PageHeader title="Runs" sub="Opening a run never runs anything." />
      <RunFilterBar filters={filters} onChange={change} {...useFilterChoices()} />
      <RunListSection title="Recent runs, newest first" list={list} />
    </Page>
  );
}
