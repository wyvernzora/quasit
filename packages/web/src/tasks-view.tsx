import { useEffect, useRef } from "react";

import { get } from "./api.js";
import { usePoll } from "./hooks.js";
import { Page, PageHeader } from "./page-header.js";
import type { Route } from "./route.js";
import { TaskList } from "./task-list.js";
import { TaskPage } from "./task-page.js";
import { type TasksAnswer, taskRows } from "./tasks.js";
import { TextLink } from "./text-link.js";
import type { SettingsStore } from "./use-settings.js";

interface Props {
  /** Whether the view is shown: the tasks are read again each time it is opened. */
  readonly active: boolean;
  readonly at: Route;
  readonly settings: SettingsStore;
}

/**
 * The workspace's tasks from `GET /tasks`, with the workflows of the settings document that start each, and the page
 * of the task the route names. The list stays mounted under a page, so it keeps its filters; only one page is.
 */
export function TasksView({ active, at, settings }: Props) {
  const tasks = usePoll(() => get<TasksAnswer>("/tasks"), 0, false, "tasks");
  // The first read is the one the hook makes when the view mounts.
  const mounted = useRef(false);
  useEffect(() => {
    if (active && mounted.current) tasks.reload();
    mounted.current = true;
  }, [active]);
  const { answer, error: settingsError } = settings.state;
  const rows = tasks.data && taskRows(tasks.data.tasks, answer?.settings, answer?.problems ?? []);
  const row = rows?.find(({ task }) => task.name === at.task);
  return (
    <>
      <div hidden={at.task !== undefined}>
        <TaskList rows={rows} set={at.set ?? ""} error={tasks.error} settingsError={settingsError} />
      </div>
      {at.task !== undefined && row === undefined && (
        <Page label={"Task " + at.task}>
          <PageHeader title={tasks.data ? "No such task" : "Task " + at.task} />
          <p>
            {tasks.error !== undefined
              ? "The tasks could not be read: " + tasks.error + ". "
              : tasks.data
                ? "The workspace has no task named " + at.task + ". "
                : "Reading the tasks… "}
            <TextLink href="#tasks">Back to the tasks</TextLink>
          </p>
        </Page>
      )}
      {row && (
        <TaskPage
          key={row.task.name}
          row={row}
          tasks={tasks.data?.tasks ?? []}
          commit={tasks.data?.commit}
          tab={at.tab ?? "overview"}
          selected={at.commit}
          active={active}
          settings={settings}
          error={tasks.error}
        />
      )}
    </>
  );
}
