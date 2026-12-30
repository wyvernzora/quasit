/** A task as `GET /tasks` lists it: its name and the targets it binds. */
interface Binder {
  readonly name: string;
  readonly tools: readonly { readonly target: string }[];
}

/**
 * The task `start` and every task it reaches through its bindings and theirs, among `tasks`; none for a task they do
 * not hold. A set visits what is added to it while it is walked, and holds each task once, so bindings that loop back
 * end.
 */
export function reachedTasks<T extends Binder>(tasks: readonly T[], start: string): readonly T[] {
  const byName = new Map(tasks.map(task => [task.name, task]));
  const names = new Set([start]);
  for (const name of names) {
    for (const { target } of byName.get(name)?.tools ?? []) {
      names.add(target);
    }
  }
  return [...names].flatMap(name => byName.get(name) ?? []);
}

/** The names of `target` and of every task that reaches it through its bindings and theirs, among `tasks`. */
export function namesReaching(tasks: readonly Binder[], target: string): ReadonlySet<string> {
  const names = new Set([target]);
  for (const reached of names) {
    for (const { name, tools } of tasks) {
      if (tools.some(tool => tool.target === reached)) {
        names.add(name);
      }
    }
  }
  return names;
}
