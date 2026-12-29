import { useEffect, useRef } from "react";

import { taskChanges } from "../draft/overlay.js";
import { focusNearest } from "../draft/revert-task.js";
import { type DraftState, draftState, loadDraft, useDraftState } from "../draft/store.js";
import { useSay } from "../controls/toast.js";
import { type Route, renamedHash } from "../routes/hashes.js";
import type { SettingsStore } from "../settings/use-document.js";
import { TaskPage } from "../task/page.js";
import { usePublished } from "../version/published.js";

import { createdText, takeCreated } from "./create/created.js";
import { owningPaths, shownTasks } from "./drafted.js";
import { rowInView, type TaskEntry, type TaskRow, taskRows } from "./entries.js";
import { missingTaskPage } from "./missing.js";
import { TaskList } from "./list.js";
import { reloadTasks, useWorkingTasks, type WorkingTasks } from "./working.js";

interface Props {
  /** Whether the view is shown: the tasks are read again each time it is opened. */
  readonly active: boolean;
  readonly at: Route;
  readonly settings: SettingsStore;
}

/**
 * The working state's tasks, with the workflows of the settings document that start each, and the page of the task the
 * route names. The list stays mounted under a page, so it keeps its filters; only one page is. The draft is read again
 * when a task's page opens, and the page of a task whose manifest it deletes offers Revert task.
 */
export function TasksView({ active, at, settings }: Props) {
  const tasks = useWorkingTasks();
  const draft = useDraftState();
  useReadAgainOnOpen(active);
  const { answer, error: settingsError } = settings.state;
  const shown = shownTasks(tasks, draft.files);
  const rows = shown && taskRows(shown.tasks, answer?.settings, answer?.problems ?? []);
  return (
    <>
      <div hidden={at.task !== undefined}>
        <TaskList
          rows={rows}
          marks={shown?.marks}
          set={at.set ?? ""}
          error={tasks.error}
          settingsError={settingsError}
        />
      </div>
      {at.task !== undefined && <OpenTask name={at.task} {...{ at, active, settings, tasks, draft, shown, rows }} />}
    </>
  );
}

interface Open extends Props {
  readonly name: string;
  readonly tasks: WorkingTasks;
  readonly draft: DraftState;
  readonly shown: ReturnType<typeof shownTasks>;
  readonly rows: readonly TaskRow[] | undefined;
}

/** The page of the task the address names, or that there is none. */
function OpenTask({ name, at, active, settings, tasks, draft, shown, rows = [] }: Open) {
  const { files } = draft;
  const row = useRowInView(rows, name, tasks.published);
  const commit = useShownCommit(tasks);
  useEffect(() => {
    if (draftState().status !== "off") {
      void loadDraft();
    }
  }, [name]);
  useCreatedNews(row?.task.name);
  if (!shown || !row) {
    return missingTaskPage({ name, tasks, files });
  }
  const { path } = row.task;
  return (
    <TaskPage
      key={path ?? row.task.name}
      row={row}
      tasks={shown.tasks}
      commit={commit}
      at={at}
      active={active}
      settings={settings}
      error={tasks.error}
      published={tasks.published}
      changed={taskChanges(files, path, owningPaths(tasks))}
    />
  );
}

/** The commit the tasks were read at, or the deployed one when none could be read. */
function useShownCommit({ data }: WorkingTasks) {
  const { answer } = usePublished();
  return data?.commit ?? answer?.commit;
}

/** Says that a task was created once its page shows it, the focus having gone with the dialog that created it. */
function useCreatedNews(shown: string | undefined) {
  const say = useSay();
  useEffect(() => {
    if (shown !== undefined && takeCreated(shown)) {
      say(createdText(shown), "draft");
      focusNearest();
    }
  }, [shown]);
}

/** The row of the task the address names, which follows the task's name; the task shown is remembered for `rowInView`. */
function useRowInView(rows: readonly TaskRow[], name: string, published: WorkingTasks["published"]) {
  const last = useRef<TaskEntry>(undefined);
  const row = rowInView(rows, name, last.current, published);
  useEffect(() => {
    const moved = renamedHash(location.hash, name, row?.task.name);
    if (moved === undefined) {
      last.current = row?.task;
    } else {
      location.replace(moved);
    }
  });
  return row;
}

function useReadAgainOnOpen(active: boolean) {
  // The first read is the store's own.
  const mounted = useRef(false);
  useEffect(() => {
    if (active && mounted.current) {
      reloadTasks();
    }
    mounted.current = true;
  }, [active]);
}
