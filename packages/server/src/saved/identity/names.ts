import { taskName } from "@quasit/catalog";

function isName(name: string) {
  try {
    taskName(name, "");
    return true;
  } catch {
    return false;
  }
}

/** Whether a set of tasks or workflows can have the name. One called `default` would look like the default set. */
export const isSetName = (set: string) => isName(set) && !set.includes("/") && set.toLowerCase() !== "default";

/** Whether a saved task can have the name: `<set>/<task>`, or `<task>` in the default set. A set holds no other set. */
export function isSavedTaskName(name: string) {
  const end = name.lastIndexOf("/");
  return isName(name) && (end < 0 || isSetName(name.slice(0, end)));
}
