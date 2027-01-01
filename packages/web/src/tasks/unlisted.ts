import type { ListedTaskUnlisted } from "@quasit/api";

const words: Readonly<Record<ListedTaskUnlisted, string>> = {
  mounted: "This task comes from a mount, so its files and history are not shown here.",
  cases: "This task is in a directory named cases, so its files and history are not shown here.",
  long: "This task's path is too long for an overlay to name, so its files and history are not shown here.",
};

/** What is said of a task without a `path`, by why it has none, in place of its files. */
export const unlistedText = (unlisted: ListedTaskUnlisted) => words[unlisted];
