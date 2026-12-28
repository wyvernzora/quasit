import type { AttentionRow } from "./rows.js";

/** What the Notifications screen shows: everything, the problems, or the failed runs. */
export type Show = "all" | "problems" | "failed";

/** The Show filter's choices, in the design's order. */
export const showChoices: readonly (readonly [Show, string])[] = [
  ["all", "Everything"],
  ["problems", "Problems"],
  ["failed", "Failed runs"],
];

/** The rows the filter lets through, the failed runs first. */
export const shownRows = (show: Show, runs: readonly AttentionRow[], problems: readonly AttentionRow[]) =>
  show === "problems" ? problems : show === "failed" ? runs : [...runs, ...problems];

/** How a read the screen lists from stands. */
export type ReadState = "reading" | "read" | "failed";

/**
 * How a read stands, by what it holds and why its last try failed. One that failed after an earlier answer is failed
 * though it holds that answer, so that its rows are listed but no row is not read as good news.
 */
export const readState = (read: unknown, error: unknown): ReadState =>
  error !== undefined ? "failed" : read !== undefined ? "read" : "reading";

/**
 * Whether the panel is drawn: once every read the filter lists from has answered or failed, and after a failed one
 * only with a row to show, since the sentence for no rows would speak for the read that failed too.
 */
export const panelDrawn = (reads: readonly ReadState[], rows: number) =>
  !reads.includes("reading") && (rows > 0 || !reads.includes("failed"));

const counted = (count: number, one: string, many: string) => String(count) + " " + (count === 1 ? one : many);

/** The panel's chip, for the rows it lists. */
export function chipText(rows: readonly AttentionRow[]) {
  const problems = rows.filter(row => row.problem).length;
  const runs = rows.length - problems;
  if (problems > 0 && runs > 0) {
    return String(rows.length) + " need attention";
  }
  if (problems > 0) {
    return counted(problems, "problem", "problems");
  }
  if (runs > 0) {
    return counted(runs, "failed run", "failed runs");
  }
  return "All clear";
}

/** What the panel says when the filter lets nothing through. */
export const emptyText: Readonly<Record<Show, string>> = {
  all: "No run has failed today, and every workflow can run.",
  problems: "No problems. Every connection, workflow and task can run.",
  failed: "No failed runs today.",
};
