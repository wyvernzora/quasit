import { callersOf } from "../../saved/links.js";
import type { Members, NamedTask } from "../../saved/members.js";
import type { LiveSettings } from "../../saved/settings.js";
import { taskRow } from "../../tasks/entries.js";

const automationsOf = (users: readonly { readonly name: string; readonly enabled: boolean }[]) =>
  users.map(({ name, enabled }) => name + (enabled ? "" : " (off)")).join(", ");

/** The names of those that call it in either set, each with where it does if that is in one of them alone. */
function callersIn(taskId: string, drafted: readonly NamedTask[], live: Members) {
  const published = callersOf(live.tasks, taskId).filter(one => one.taskId !== taskId);
  const has = (callers: readonly NamedTask[], one: NamedTask) => callers.some(each => each.taskId === one.taskId);
  return [
    ...drafted.map(one => one.name + (has(published, one) ? "" : " (in the draft)")),
    ...published.filter(one => !has(drafted, one)).map(({ name }) => name + " (live)"),
  ];
}

interface Sets {
  readonly drafted: Members;
  readonly published: Members;
  readonly settings: LiveSettings | undefined;
}

/** What uses a task that is to go, a sentence for each way, and what that leads to. */
export function usesOf(task: NamedTask, { drafted, published, settings }: Sets): string[] {
  const { starters, pollers, told, callers: ofDraft } = taskRow(task, drafted.tasks, settings);
  const callers = callersIn(task.taskId, ofDraft, published);
  const uses = [
    ...(starters.length > 0 ? [`It is started by ${automationsOf(starters)}.`] : []),
    ...(pollers.length > 0 ? [`It is polled by ${automationsOf(pollers)}.`] : []),
    ...(callers.length > 0 ? [`It is called by ${callers.join(", ")}.`] : []),
    ...(told ? ["It is told about failures."] : []),
    ...(settings ? [] : ["The settings could not be read, so an automation may use it."]),
  ];
  return uses.length > 0 ? [...uses, "The review then says what stands against publishing."] : [];
}
