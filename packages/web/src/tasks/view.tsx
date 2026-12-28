import { useEffect, useRef } from "react";

import { get } from "../api/client.js";
import { deletesTask, taskChanges } from "../draft/overlay.js";
import { draftState, loadDraft, useDraftState } from "../draft/store.js";
import { RevertTask } from "../draft/revert-task.js";
import { usePoll } from "../reads/hooks.js";
import { Page, PageHeader } from "../controls/page-header.js";
import type { Route } from "../routes/hashes.js";
import { TaskPage } from "../task/page.js";
import { TextLink } from "../controls/text-link.js";
import type { SettingsStore } from "../settings/use-document.js";

import { type TasksAnswer, taskRows } from "./entries.js";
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
  // The first read is the one the hook makes when the view mounts.
  const mounted = useRef(false);
  useEffect(() => {
    if (active && mounted.current) {
      tasks.reload();
    }
    mounted.current = true;
  }, [active]);
  const { answer, error: settingsError } = settings.state;
  const rows = tasks.data && taskRows(tasks.data.tasks, answer?.settings, answer?.problems ?? []);
  const row = rows?.find(({ task }) => task.name === at.task);
  const draft = useDraftState();
  useEffect(() => {
    if (at.task !== undefined && draftState().status !== "off") {
      void loadDraft();
    }
  }, [at.task]);
  const deleted = row !== undefined && deletesTask(draft.files, row.task.path);
  const paths = (tasks.data?.tasks ?? []).flatMap(({ path }) => (path === undefined ? [] : [path]));
  return (
    <>
      <div hidden={at.task !== undefined}>
        <TaskList rows={rows} set={at.set ?? ""} error={tasks.error} settingsError={settingsError} />
      </div>
      {at.task !== undefined && (row === undefined || deleted) && (
        <Page label={"Task " + at.task}>
          <PageHeader title={tasks.data ? "No such task" : "Task " + at.task} />
          <p>
            {deleted
              ? "The draft deletes the task " + at.task + ". "
              : tasks.error !== undefined
                ? "The tasks could not be read: " + tasks.error + ". "
                : tasks.data
                  ? "The workspace has no task named " + at.task + ". "
                  : "Reading the tasks… "}
            <TextLink href="#tasks">Back to the tasks</TextLink>
          </p>
          {deleted && row.task.path !== undefined && (
            <div className="mt-3 flex flex-wrap items-center gap-2.5">
              <RevertTask task={{ name: row.task.name, path: row.task.path }} published={paths} />
            </div>
          )}
        </Page>
      )}
      {row && !deleted && (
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
          changed={taskChanges(draft.files, row.task.path, paths)}
        />
      )}
    </>
  );
}
