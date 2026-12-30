import { shortName } from "../../tasks/sets.js";

const maxLength = 64;

/** The namespace a key-value tool granted to `task` starts with: its last segment in a namespace's characters. */
export const namespaceOf = (task: string) =>
  shortName(task)
    .replace(/[^a-zA-Z0-9-]/gu, "-")
    .toLowerCase()
    .replace(/^-+/, "")
    .slice(0, maxLength);

/** Whether the server's key-value tools take `namespace`. */
export const isNamespace = (namespace: string) =>
  /^[a-z0-9][a-z0-9-]*$/.test(namespace) && namespace.length <= maxLength;

/** What a namespace may hold, for a field that holds anything else. */
export const namespaceRule =
  "A namespace has up to 64 lower-case letters, digits and dashes, and starts with a letter or a digit.";
