import { useEffect, useState } from "react";

import type { RunStatus } from "@quasit/api";

import { readRunStats } from "../api/runs.js";
import { usePoll } from "../reads/hooks.js";
import { Page, PageHeader } from "../controls/page-header.js";
import { publishedTasks } from "../tasks/working.js";

import { MetricsPanel } from "./metrics-panel.js";
import { RunFilterBar } from "./filter-bar.js";
import { RunListSection } from "./list-section.js";
import { anyRun, type Period, queryKey, type RunFilters, statsQuery } from "./query.js";
import { listRefreshMs, useRunList } from "./use-list.js";

interface Props {
  /** Whether the list is shown, which is when it refreshes. */
  readonly active: boolean;
  /** The workflow the address narrows the list to, which replaces the filters when it changes. */
  readonly workflow: string | undefined;
  /** The status the address narrows the list to, which replaces the filters when it changes. */
  readonly status: RunStatus | undefined;
  /** The workflows of the settings document, for the Workflow filter. */
  readonly workflows: readonly { readonly id: string; readonly name: string }[];
}

/** The tasks' names for the Task filter, read while the list is shown, again on its interval until a read succeeds. */
function useTaskNames(active: boolean) {
  const [read, setRead] = useState(false);
  const tasks = usePoll(publishedTasks, listRefreshMs, active && !read, "tasks");
  if (!read && tasks.data !== undefined) {
    setRead(true);
  }
  return tasks.data?.tasks.map(task => task.name) ?? [];
}

function useRunFilters(workflow: string | undefined, status: RunStatus | undefined) {
  const [filters, setFilters] = useState<RunFilters>(anyRun);
  const [period, setPeriod] = useState<Period>("24h");
  const named = workflow !== undefined || status !== undefined;
  useEffect(() => {
    if (named) {
      setFilters({ ...anyRun, ...(workflow !== undefined && { workflow }), ...(status !== undefined && { status }) });
    }
  }, [workflow, status]);
  const change = (next: Partial<RunFilters>) => {
    setFilters({ ...filters, ...next });
    // Once changed, the filters are no longer the runs the address named, so naming them again applies.
    if (named) {
      location.hash = "#runs";
    }
  };
  return { filters, period, setPeriod, change };
}

const isUnfiltered = (filters: RunFilters) =>
  Object.entries(anyRun).every(([key, value]) => filters[key as keyof RunFilters] === value);

/**
 * The runs screen: the figures for a period, the filters, and the runs they let through, newest first. The figures
 * and the newest page are read again every few seconds while the screen is shown. Opening a run runs nothing.
 */
export function RunsList({ active, workflow, status, workflows }: Props) {
  const { filters, period, setPeriod, change } = useRunFilters(workflow, status);
  const figures = statsQuery(filters, period);
  const stats = usePoll(() => readRunStats(figures), listRefreshMs, active, queryKey(figures));
  const tasks = useTaskNames(active);
  const list = useRunList(filters, active);
  const unfiltered = isUnfiltered(filters);
  return (
    <Page label="Runs">
      <PageHeader title="Runs" sub="Opening a run never runs anything." />
      <MetricsPanel
        stats={stats.data}
        error={stats.error}
        none={unfiltered && list.runs?.length === 0}
        period={period}
        onPeriod={setPeriod}
        onShow={status => {
          change({ status, workflow: "" });
        }}
      />
      <RunFilterBar filters={filters} onChange={change} workflows={workflows} tasks={tasks} />
      <RunListSection
        title="Recent runs, newest first"
        runs={list.runs}
        error={list.error}
        more={list.next !== undefined}
        onMore={list.more}
      />
    </Page>
  );
}
