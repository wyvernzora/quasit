/** A commit as `GET /history` and `GET /commit` describe it. */
export interface HistoryCommit {
  readonly commit: string;
  readonly message: string;
  readonly committedAt: number;
}

/** A page of `GET /history`: up to 50 commits, newest first, and the cursor of the next page when there is one. */
export interface HistoryAnswer {
  readonly commits: readonly HistoryCommit[];
  readonly cursor?: string;
}

/**
 * The commits of a task's history read so far: the pages in order, the cursor of the next page, the page being read
 * (by its cursor, "" for the first), and why the last read failed, with the cursor it asked for.
 */
export interface HistoryState {
  readonly task: string;
  readonly commits: readonly HistoryCommit[];
  readonly read: boolean;
  readonly cursor?: string | undefined;
  readonly asking?: string;
  readonly failed?: { readonly cursor: string; readonly error: string };
}

export const historyStart = (task: string): HistoryState => ({ task, commits: [], read: false });

/** What was read, without the read in flight or the failure. */
const kept = ({ task, commits, read, cursor }: HistoryState): HistoryState => ({ task, commits, read, cursor });

/** The state while the page at `cursor` is read. */
export const asking = (state: HistoryState, cursor: string): HistoryState => ({ ...kept(state), asking: cursor });

export type PageOutcome = { readonly page: HistoryAnswer } | { readonly error: string };

/**
 * The state once the page read for `task` at `cursor` settles: its commits after those read before, or its failure. An
 * answer for another task, or for a page other than the one being read, is dropped.
 */
export function answered(state: HistoryState, task: string, cursor: string, outcome: PageOutcome): HistoryState {
  if (task !== state.task || cursor !== state.asking) return state;
  if ("error" in outcome) return { ...kept(state), failed: { cursor, error: outcome.error } };
  return { task, commits: [...state.commits, ...outcome.page.commits], read: true, cursor: outcome.page.cursor };
}

// ponytail: pages are read on their own for a commit the address names only up to 200 commits, four pages; a link to an older one opens the newest until its page is asked for. A server route that finds a commit's place would lift it.
export const searched = 200;

/** The commit the address names, when it names one by its full object name; any other segment names none. */
const named = (wanted: string | undefined) =>
  wanted !== undefined && /^[0-9a-f]{40}$/.test(wanted) ? wanted : undefined;

/**
 * Which commit is selected: the one the address names, else the newest; `undefined` while the named one may still be
 * on a page not read yet, or before there is any. A name that the whole history does not hold, or that is not among
 * the commits read once `searched` of them are, selects the newest.
 */
export function selection(state: HistoryState, wanted: string | undefined): number | undefined {
  if (state.commits.length === 0) return undefined;
  const name = named(wanted);
  const index = name === undefined ? 0 : state.commits.findIndex(({ commit }) => commit === name);
  if (index >= 0) return index;
  return state.cursor === undefined || state.commits.length >= searched ? 0 : undefined;
}

/**
 * The commit the one at `index` is compared with, what it changed being the difference: the next older one of the
 * list, `null` for the oldest of the whole history, whose files are all new, and `undefined` while the next older one
 * is on a page not read yet.
 */
export function comparedWith(state: HistoryState, index: number): string | null | undefined {
  const older = state.commits[index + 1];
  if (older) return older.commit;
  return state.cursor === undefined ? null : undefined;
}

/**
 * The page to read next on its own: the first, then the next while the selected commit is not found, or while the
 * commit it is compared with is on it.
 */
export function nextRead(state: HistoryState, wanted: string | undefined): string | undefined {
  if (!state.read) return "";
  const index = selection(state, wanted);
  if (index === undefined || comparedWith(state, index) === undefined) return state.cursor;
  return undefined;
}

const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
const dayOfYear = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

/**
 * When a commit was made, in the browser's time zone: "Today 09:15", "12 Dec", "12 Dec 2025" in another year, or a
 * dash when git read no date.
 */
export function committedText(at: number, now: number) {
  if (at === 0) return "—";
  const then = new Date(at);
  const today = new Date(now);
  if (then.toDateString() === today.toDateString()) return "Today " + time.format(at);
  return (then.getFullYear() === today.getFullYear() ? day : dayOfYear).format(at);
}
