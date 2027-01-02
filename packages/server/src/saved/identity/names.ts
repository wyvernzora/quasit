/** Whether a saved task can have the name, which tells nothing of its set. */
export const isTaskName = (name: string) => /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*$/.test(name);

/** Whether a set of tasks or automations can have the name. One called `default` would look like the default set. */
export const isSetName = (set: string) => isTaskName(set) && set.toLowerCase() !== "default";
