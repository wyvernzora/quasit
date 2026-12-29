import type { ListedTaskUnlisted } from "@quasit/api";

const words: Readonly<Record<ListedTaskUnlisted, { readonly chip: string; readonly text: string }>> = {
  mounted: {
    chip: "Files from a mount",
    text: "This task comes from a mount, so its files and history are not shown here.",
  },
  cases: {
    chip: "In a cases directory",
    text: "This task is in a directory named cases, so its files and history are not shown here.",
  },
  long: {
    chip: "Path too long",
    text: "This task's path is too long for an overlay to name, so its files and history are not shown here.",
  },
};

/**
 * What the page says of a task without a `path`, by why it has none: the header's chip, and the sentence its History
 * tab and a workflow's Code tab show instead of files, all from here so that they cannot disagree.
 */
export const unlistedChip = (unlisted: ListedTaskUnlisted) => words[unlisted].chip;
export const unlistedText = (unlisted: ListedTaskUnlisted) => words[unlisted].text;
