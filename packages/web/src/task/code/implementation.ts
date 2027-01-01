/** The chip beside the file: the commit it was read at, short, and that it is only read here. */
export const codeChip = (commit: string | undefined) =>
  commit === undefined ? "Read-only" : "Published " + commit.slice(0, 7) + ", read-only";
