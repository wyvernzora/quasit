import { useEffect, useRef } from "react";

import { get } from "./api.js";
import { usePoll } from "./hooks.js";
import { TaskList } from "./task-list.js";
import { type TasksAnswer, taskRows } from "./tasks.js";
import type { SettingsStore } from "./use-settings.js";

interface Props {
  /** Whether the view is shown: the tasks are read again each time it is opened. */
  readonly active: boolean;
  readonly settings: SettingsStore;
}

/** The workspace's tasks from `GET /tasks`, with the workflows of the settings document that start each. */
export function TasksView({ active, settings }: Props) {
  const tasks = usePoll(() => get<TasksAnswer>("/tasks"), 0, false, "tasks");
  // The first read is the one the hook makes when the view mounts.
  const mounted = useRef(false);
  useEffect(() => {
    if (active && mounted.current) tasks.reload();
    mounted.current = true;
  }, [active]);
  const { answer, error: settingsError } = settings.state;
  const rows = tasks.data && taskRows(tasks.data.tasks, answer?.settings.workflows ?? [], answer?.problems ?? []);
  return <TaskList rows={rows} error={tasks.error} settingsError={settingsError} />;
}
