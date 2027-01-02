import { useEffect, useState } from "react";

import { useSay } from "../controls/toast.js";
import { unsavedTask } from "../draft/session.js";
import type { Route } from "../routes/hashes.js";
import { draft, live, type Members, type NamedTask, taskAt } from "../saved/members.js";
import { useIsPending } from "../saved/pending.js";
import { type LiveSettings, settings } from "../saved/settings.js";
import { workspace } from "../saved/workspace.js";
import { guardLeave } from "../shell/leave-guard.js";
import { TaskPage } from "../task/page.js";

import { createdText, takeCreated } from "./create/created.js";
import { taskRows } from "./entries.js";
import { TaskList } from "./list.js";
import { MissingTask } from "./missing.js";
import { draftMarks } from "./saved.js";

interface Props {
  /** Whether the view is shown, which is when the lists on a task's page refresh. */
  readonly active: boolean;
  readonly at: Route;
}

/**
 * The draft's tasks, with the live automations that start each, and the page of the task the route names. The list
 * stays mounted under a page, so it keeps its filters; only one page is. Closing the browser's page asks first while
 * something typed is not saved.
 */
export function TasksView({ active, at }: Props) {
  const { value: drafted } = draft.useSnapshot();
  const { value: published } = live.useSnapshot();
  const { value: running } = settings.useSnapshot();
  const isPending = useIsPending();
  useEffect(() => {
    guardLeave(isPending);
  }, [isPending]);
  const linked = {
    tasks: drafted?.tasks ?? new Map<string, never>(),
    ...{ connections: running?.connections, builtins: running?.builtins },
  };
  return (
    <>
      <div hidden={at.task !== undefined}>
        <TaskList
          rows={drafted && taskRows(drafted.tasks, running)}
          marks={drafted && draftMarks(drafted.tasks, published?.tasks)}
          set={at.set}
          areAutomationsRead={running !== undefined}
          isUsed={({ setId }) => canBeUsed(setId, published, running)}
        />
      </div>
      {at.task !== undefined && <OpenTask address={at.task} {...{ at, active, linked, published }} />}
    </>
  );
}

/** Whether a published task or an automation is in a set, which it can be as long as either is not read. */
const canBeUsed = (setId: string | null, published: Members | undefined, running: LiveSettings | undefined) =>
  !published || !running || [...published.tasks.values(), ...running.automations].some(user => user.setId === setId);

interface Open extends Props, Pick<Parameters<typeof TaskPage>[0], "linked"> {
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
  useCreatedNews(task);
  if (task) {
    return <TaskPage key={task.taskId} task={task} published={published} {...page} />;
  }
  const isRead = error === undefined && now !== undefined && drafted?.snapshotId === now.heads.draftId;
  return <MissingTask {...{ address, taskId, isRead }} live={published} />;
}

/** Focus the task's code, in its editor or as plain text until that is there, else the task page's tab in view. */
function focusNearest() {
  requestAnimationFrame(() => {
    const editor = document.querySelector<HTMLElement>('section[aria-label="Code"] :is(.cm-content, textarea)');
    (editor ?? document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]'))?.focus();
  });
}

/** Says that a task was created once its page shows it, the focus having gone with the dialog that created it. */
function useCreatedNews(shown: NamedTask | undefined) {
  const say = useSay();
  useEffect(() => {
    if (shown && takeCreated(shown.taskId)) {
      say(createdText(shown.name), "draft");
      focusNearest();
    }
  }, [shown?.taskId]);
}
