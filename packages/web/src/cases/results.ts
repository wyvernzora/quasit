import { type Case, type CaseGot, caseVerdict, isCaseFile } from "@quasit/catalog/case";

import type { DraftFiles } from "../draft/server.js";
import * as draft from "../draft/store.js";
import * as published from "../version/published.js";

import type { SavedCase } from "./list.js";
import { replay, type Replayed } from "./replay.js";

/** Whether a case passed, or what its replay got instead: the run's output or error, or why there was no run to judge. */
export type Verdict =
  { readonly status: "passed" } | { readonly status: "failed"; readonly got: CaseGot | { readonly reason: string } };

/** The verdict on what a replay of a case came to; one with no run to judge fails, as on the command line. */
const verdictOf = (saved: Case, replayed: Replayed): Verdict =>
  "ended" in replayed ? caseVerdict(saved, replayed.ended) : { status: "failed", got: replayed };

/** A case's last result as it stands now. */
export type CaseResult = { readonly status: "not run" | "running" } | Verdict;

/** A verdict with what it was computed on. */
interface Computed {
  readonly verdict: Verdict;
  readonly commit: string | undefined;
  /** The draft's files the run was started over. */
  readonly files: DraftFiles;
  readonly text: string;
}

/** The results of this page's life, by the case's path, the case that is running, and who hears of a change. */
const results = new Map<string, Computed>();
let running: string | undefined;
let busy = false;
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) {
    listener();
  }
};
// A change of either can make a result one of something else.
draft.subscribe(changed);
published.subscribe(changed);

/** Hear of each change a result may have, until the function it returns is called. */
export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const notRun: CaseResult = { status: "not run" };
const isRunning: CaseResult = { status: "running" };

/**
 * The last result of a case, while the commit, the draft and the case's text are still those it was computed on. A
 * working tree has no commit, so a change on its disk leaves a result as it was.
 */
export function resultOf({ path, text }: Pick<SavedCase, "path" | "text">): CaseResult {
  if (path === running) {
    return isRunning;
  }
  const computed = results.get(path);
  const current =
    computed?.text === text && computed.commit === commitNow() && sameDraft(computed, draft.draftState().files);
  return current ? computed.verdict : notRun;
}

const commitNow = () => published.publishedState().answer?.commit;

/**
 * Whether the draft is still, as far as it counts, the one a verdict was computed on. A run reads no case file, so for
 * a verdict on one those do not count; the server reads them all before it starts one, so without a run each does.
 */
function sameDraft({ verdict, files }: Computed, now: DraftFiles) {
  if (files === now) {
    return true;
  }
  const noRun = "got" in verdict && "reason" in verdict.got;
  const counted = noRun ? (all: DraftFiles) => [...all] : taskFiles;
  const before = counted(files);
  return before.length === counted(now).length && before.every(([path, text]) => now.get(path) === text);
}

const taskFiles = (files: DraftFiles) =>
  [...files].filter(([path]) => {
    const [directory, file = ""] = path.split("/").slice(-2);
    return directory !== "cases" || !isCaseFile(file);
  });

/**
 * Run `cases` one at a time in the order of their paths, and settle on how many passed of how many ran: a case that
 * does not parse and those left when `signal` aborts do not count. While cases run, asking again runs none and settles
 * on nothing.
 */
export async function runAll(cases: readonly SavedCase[], signal: AbortSignal) {
  if (busy) {
    return undefined;
  }
  busy = true;
  const verdicts: Verdict[] = [];
  try {
    for (const each of cases.toSorted((a, b) => (a.path < b.path ? -1 : 1))) {
      const verdict = signal.aborted ? undefined : await run(each, signal);
      if (verdict) {
        verdicts.push(verdict);
      }
    }
  } finally {
    busy = false;
  }
  return { passed: verdicts.filter(({ status }) => status === "passed").length, ran: verdicts.length };
}

/** Run one case, as `runAll` runs a list of it alone. */
export const runOne = (saved: SavedCase, signal: AbortSignal) => runAll([saved], signal);

/** Run a case and keep its result. A run that was cancelled leaves the result before it. */
async function run({ task, path, text, parsed }: SavedCase, signal: AbortSignal) {
  if ("fault" in parsed) {
    return undefined;
  }
  const { files } = draft.draftState();
  const shown = commitNow();
  running = path;
  try {
    changed();
    const replayed = await replay({ task, saved: parsed.case, files, signal });
    if (!replayed) {
      return undefined;
    }
    const verdict = verdictOf(parsed.case, replayed);
    // The server may have deployed another commit than the page shows, and the run says which it ran.
    const commit = "ended" in replayed ? replayed.ended.run.commit : shown;
    results.set(path, { verdict, files, text, commit });
    return verdict;
  } finally {
    running = undefined;
    changed();
  }
}
