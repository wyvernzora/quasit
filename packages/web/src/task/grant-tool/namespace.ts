import { shortName } from "../../tasks/sets.js";

const maxLength = 64;

/** The namespace a key-value tool granted to `task` starts with: its last segment in a namespace's characters. */
export const namespaceOf = (task: string) =>
  shortName(task)
    .replace(/[^a-zA-Z0-9-]/gu, "-")
    .toLowerCase()
    .replace(/^-+/, "")
    .slice(0, maxLength);
