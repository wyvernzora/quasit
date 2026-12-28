import { useEffect, useRef } from "react";

import { get } from "../api/client.js";
import { deletesTask, taskChanges } from "../draft/overlay.js";
import { draftState, loadDraft, useDraftState } from "../draft/store.js";
import { usePoll } from "../reads/hooks.js";
import type { Route } from "../routes/hashes.js";
import { TaskPage } from "../task/page.js";
import type { SettingsStore } from "../settings/use-document.js";
import type { SettingsAnswer } from "../settings/document.js";

import { type TaskRow, type TasksAnswer, taskRows } from "./entries.js";
import { missingTaskPage, type TasksRead } from "./missing.js";
import { TaskList } from "./list.js";

interface Props {
  /** Whether the view is shown: the tasks are read again each time it is opened. */
  readonly active: boolean;
  readonly at: Route;
  readonly settings: SettingsStore;
}

/**
 * The workspace's tasks from `GET /tasks`, with the workflows of the settings document that start each, and the page
 * of the task the route names. The list stays mounted under a page, so it keeps its filters; only one page is. The
 * draft is read again when a task's page opens, and a task whose manifest it deletes is not in it, its page offering
 * Revert task.
 */
export function TasksView({ active, at, settings }: Props) {
  const tasks = usePoll(() => get<TasksAnswer>("/tasks"), 0, false, "tasks");
  useReadAgainOnOpen(active, tasks.reload);
  const { answer, error: settingsError } = settings.state;
  const rows = rowsOf(tasks.data, answer);
  const row = rows?.find(({ task }) => task.name === at.task);
  const draft = useDraftState();
  useEffect(() => {
    if (at.task !== undefined && draftState().status !== "off") {
      void loadDraft();
    }
  }, [at.task]);
  const deleted = row !== undefined && deletesTask(draft.files, row.task.path);
  const paths = taskPaths(tasks.data);
  const missing = at.task !== undefined && (row === undefined || deleted);
  return (
    <>
      <div hidden={at.task !== undefined}>
        <TaskList rows={rows} set={at.set ?? ""} error={tasks.error} settingsError={settingsError} />
      </div>
      {missing && missingTaskPage({ name: at.task, tasks, deletedTask: deleted ? row.task : undefined, paths })}
      {row &&
        !deleted &&
        taskPage({ row, tasks, at, active, settings, changed: taskChanges(draft.files, row.task.path, paths) })}
    </>
  );
}

interface Shown {
  readonly row: TaskRow;
  readonly tasks: TasksRead;
  readonly at: Route;
  readonly active: boolean;
  readonly settings: SettingsStore;
  readonly changed: ReturnType<typeof taskChanges>;
}

function taskPage({ row, tasks, at, active, settings, changed }: Shown) {
  return (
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
      changed={changed}
    />
  );
}

const rowsOf = (tasks: TasksAnswer | undefined, answer: SettingsAnswer | undefined) =>
  tasks && taskRows(tasks.tasks, answer?.settings, answer?.problems ?? []);

const taskPaths = (answer: TasksAnswer | undefined) =>
  (answer?.tasks ?? []).flatMap(({ path }) => (path === undefined ? [] : [path]));

function useReadAgainOnOpen(active: boolean, reload: () => void) {
  // The first read is the one the hook makes when the view mounts.
  const mounted = useRef(false);
  useEffect(() => {
    if (active && mounted.current) {
      reload();
    }
    mounted.current = true;
  }, [active]);
}
