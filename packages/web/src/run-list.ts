import type { RunSummary } from "./api.js";

/**
 * What the run list is narrowed to: a task's exact name, a status, test runs, other runs or both, and the ID of the
 * workflow that started the runs.
 */
export interface RunFilters {
  readonly task: string;
  readonly status: string;
  readonly test: "all" | "test" | "other";
  readonly workflow: string;
}

export const noFilters: RunFilters = { task: "", status: "", test: "all", workflow: "" };

/** How many runs one page of the list asks for. */
export const pageSize = 50;

/**
 * The `GET /runs` path for one page of the list: the filters that narrow it, and `after`, the cursor an earlier page
 * answered as `next`, to page back from there. A filter left empty or at `all` is not sent.
 */
export function listPath(filters: RunFilters, after: string | undefined) {
  const query = new URLSearchParams({ limit: String(pageSize) });
  if (filters.task.trim()) query.set("task", filters.task.trim());
  if (filters.status) query.set("status", filters.status);
  if (filters.test !== "all") query.set("test", String(filters.test === "test"));
  if (filters.workflow) query.set("workflow", filters.workflow);
  if (after !== undefined) query.set("after", after);
  return "/runs?" + query.toString();
}

/**
 * Whether a run passes the filters. A server that answers the filters already passes only such runs; one that ignores
 * them answers every run, and the list keeps only the matching ones.
 */
export function matches(filters: RunFilters, run: RunSummary) {
  if (filters.task.trim() && run.task !== filters.task.trim()) return false;
  if (filters.status && run.status !== filters.status) return false;
  if (filters.workflow && run.workflow?.id !== filters.workflow) return false;
  return filters.test === "all" || (run.test === true) === (filters.test === "test");
}

/**
 * The cursors of the pages passed on the way back, newest first: the last one is where the shown page starts. An empty
 * list is the newest page.
 */
export type Pages = readonly string[];

/** The pages after going one page older, which only an answer with `next` allows. */
export function older(pages: Pages, next: string | undefined): Pages {
  return next === undefined ? pages : [...pages, next];
}

/** The pages after going one page newer. */
export function newer(pages: Pages): Pages {
  return pages.slice(0, -1);
}

/** The cursor the shown page starts after, none for the newest. */
export const cursor = (pages: Pages) => pages.at(-1);
