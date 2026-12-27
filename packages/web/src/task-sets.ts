/** A task's short name: the last segment of its name, which is the whole name when it has one segment. */
export const shortName = (name: string) => name.slice(name.lastIndexOf("/") + 1);
