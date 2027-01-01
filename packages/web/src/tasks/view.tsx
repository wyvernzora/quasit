import { useEffect, useState } from "react";

import { useSay } from "../controls/toast.js";
import { focusNearest } from "../draft/revert-task.js";
import { unsavedTask } from "../draft/session.js";
import type { Route } from "../routes/hashes.js";
import { draft, live, type Members, taskAt } from "../saved/members.js";
import { useIsPending } from "../saved/pending.js";
import { settings as liveSettings } from "../saved/settings.js";
import { workspace } from "../saved/workspace.js";
import type { SettingsStore } from "../settings/use-document.js";
import { guardLeave } from "../shell/leave-guard.js";
import { TaskPage } from "../task/page.js";

import { createdText, takeCreated } from "./create/created.js";
import { taskRows } from "./entries.js";
import { TaskList } from "./list.js";
import { MissingTask } from "./missing.js";
import { draftMarks, entryOf, settingsOf } from "./saved.js";
import { pathOrder } from "./sets.js";

interface Props {
  /** Whether the view is shown, which is when the lists on a task's page refresh. */
  readonly active: boolean;
  readonly at: Route;
  /** What the runs and the workflows on a task's page still go by. */
  readonly settings: SettingsStore;
}

/**
 * The draft's tasks, with the live workflows that start each, and the page of the task the route names. The list stays
 * mounted under a page, so it keeps its filters; only one page is. Closing the browser's page asks first while something
 * typed is not saved.
 */
export function TasksView({ active, at, settings }: Props) {
  const { value: drafted } = draft.useSnapshot();
  const { value: published } = live.useSnapshot();
  const { value: running } = liveSettings.useSnapshot();
  const isPending = useIsPending();
  useEffect(() => {
    guardLeave(isPending);
  }, [isPending]);
  const nameOf = (taskId: string) => taskAt(taskId, drafted, published)?.name ?? taskId;
  const linked = { tasks: drafted?.tasks ?? new Map<string, never>(), connections: running?.connections };
  const entries = [...linked.tasks.values()]
    .map(task => entryOf(task, linked))
    .sort((one, other) => pathOrder(one.name, other.name));
  const listed = { entries, linked, document: running && settingsOf(running, nameOf) };
  return (
    <>
      <div hidden={at.task !== undefined}>
        <TaskList
          rows={drafted && taskRows(entries, listed.document, [])}
          marks={drafted && draftMarks(drafted.tasks, published?.tasks)}
          set={at.set ?? ""}
          areWorkflowsRead={running !== undefined}
        />
      </div>
      {at.task !== undefined && <OpenTask address={at.task} {...{ at, active, settings, listed, published }} />}
    </>
  );
}

interface Open extends Props, Pick<Parameters<typeof TaskPage>[0], "listed"> {
  readonly address: string;
  readonly published: Members | undefined;
}

/**
 * The task of an address, and its ID once a task had the address. It stays the same one when it is given another name or
 * another task gets its name. What is typed into a task keeps it.
 */
function useTaskOf(address: string, drafted: Members | undefined) {
  const [seen, setSeen] = useState({ address, taskId: address });
  const taskId = seen.address === address ? seen.taskId : address;
  const task = taskAt(taskId, drafted) ?? unsavedTask(taskId);
  if (task && task.taskId !== taskId) {
    setSeen({ address, taskId: task.taskId });
  }
  return { task, taskId };
}

/** The page of the task the address names, or that there is none. */
function OpenTask({ address, published, ...page }: Open) {
  const drafted = draft.useSnapshot().value;
  const { value: now, error } = workspace.useSnapshot();
  const { task, taskId } = useTaskOf(address, drafted);
  useCreatedNews(task?.name);
  if (task) {
    return <TaskPage key={task.taskId} task={task} published={published} {...page} />;
  }
  const isRead = error === undefined && now !== undefined && drafted?.snapshotId === now.heads.draftId;
  return <MissingTask {...{ address, taskId, isRead }} live={published} />;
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
