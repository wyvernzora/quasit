import type { TaskChange } from "@quasit/api/internal";

import type { ReadHistory } from "../../saved/history.js";

export interface HistoryRow {
  readonly change: TaskChange;
  /** The change before it: null for the first one, and undefined while it is not read. */
  readonly earlier: TaskChange | null | undefined;
  readonly word: string;
  readonly isLive: boolean;
}

function wordOf({ operation, versionId }: TaskChange, earlier: HistoryRow["earlier"]) {
  if (versionId === null) {
    return "Removed";
  }
  if (operation === "rollback") {
    return "Went back";
  }
  return earlier === null || earlier?.versionId === null ? "New" : "Published";
}

/** A row for each change that was read. The newest made what is live, unless it took the task away. */
export const historyRows = ({ changes, next }: ReadHistory): HistoryRow[] =>
  changes.map((change, index) => {
    const earlier = changes[index + 1] ?? (next === undefined ? null : undefined);
    return { change, earlier, word: wordOf(change, earlier), isLive: index === 0 && change.versionId !== null };
  });
