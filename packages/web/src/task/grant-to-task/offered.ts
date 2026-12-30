import type { DraftFiles } from "../../draft/server.js";
import { grantsIn } from "../../manifest/new-grants.js";
import { isUnloaded, type TaskEntry } from "../../tasks/entries.js";
import { reachedTasks } from "../../tasks/reached.js";
import { type Offered, taskOffered } from "../grant-tool/offered.js";

/** What `task` binds, by the draft's text of its file where it has one: the list lags a write, or knows Published alone. */
function targetsOf({ path = "", tools }: TaskEntry, files: DraftFiles) {
  const text = files.get(path + "/task.yaml");
  return typeof text === "string" ? grantsIn(text) : tools;
}

/**
 * The tasks that `task` can be granted to: every other that loads and whose file can be written. One that binds it
 * already does call it, and one that `task` reaches cannot, since the server refuses a binding that leads back.
 */
export function offeredFrom(task: string, tasks: readonly TaskEntry[], files: DraftFiles): Offered[] {
  const binders = tasks.map(each => ({ name: each.name, tools: targetsOf(each, files) }));
  const callers = new Set(binders.filter(({ tools }) => tools.some(({ target }) => target === task)).map(nameOf));
  const reached = new Set(reachedTasks(binders, task).map(nameOf));
  return tasks
    .filter(each => each.name !== task && each.path !== undefined && !isUnloaded(each))
    .map(each => {
      if (callers.has(each.name)) {
        return { ...taskOffered(each), off: "Already calls it" };
      }
      return { ...taskOffered(each), ...(reached.has(each.name) && { off: "Would call itself" as const }) };
    });
}

const nameOf = ({ name }: { readonly name: string }) => name;
