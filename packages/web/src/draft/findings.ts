import {
  checkDraft,
  type CheckFinding,
  type DraftCheck,
  readDraftCheck,
  type SavedWorkspace,
  type WorkspaceHeads,
} from "@quasit/api/internal";

import { describe, via } from "../api/client.js";
import { followed } from "../saved/followed.js";
import { draft, type Members } from "../saved/members.js";
import { createStore, type Read } from "../saved/store.js";
import { isOfNow, workspace } from "../saved/workspace.js";

import { isDirty } from "./edits/state.js";
import { isBeingSaved, type SessionState } from "./task-edits.js";
import { fieldLabels, type TaskValues } from "./task-values.js";

type Report = NonNullable<DraftCheck["last"]>["report"];
export type TaskReport = Report["tasks"][number];

/** What was found of one snapshot, as the settings were while `liveId` was live. */
interface Checked {
  readonly snapshotId: string;
  readonly liveId: string;
  readonly report: Report;
}

const checkKey = ({ draftId, liveId }: WorkspaceHeads, state: SavedWorkspace["draftCheck"]) =>
  JSON.stringify([draftId, liveId, state]);

/** What the workspace tells of the check while this is the answer about it. */
function stateOf({ heads, pending, last }: DraftCheck) {
  const isOwed = pending?.snapshotId === heads.draftId && pending.draftSeq === heads.draftSeq;
  return isOwed ? "pending" : last?.isCurrent ? "checked" : "unchecked";
}

/** What the check that follows each save found, read again when it ends. */
export const followingCheck = followed<DraftCheck>({
  keyOf: ({ heads, draftCheck }) => checkKey(heads, draftCheck),
  read: async () => {
    const value = await readDraftCheck({ via });
    return { heads: value.heads, key: checkKey(value.heads, stateOf(value)), value };
  },
});

interface Whole extends Read<Checked> {
  readonly isAsked?: boolean;
  /** What the check that failed was asked for. */
  readonly of?: { readonly taskId: string; readonly snapshotId: string };
}

/** What the last check of every task found, which somebody asked for. */
const whole = createStore<Whole>({});

/** Check every task of the draft as it is now, for the page of `taskId`. */
export async function checkWhole(taskId: string) {
  const snapshotId = draft.snapshot().value?.snapshotId;
  if (snapshotId === undefined || whole.store.snapshot().isAsked) {
    return;
  }
  whole.set({ isAsked: true });
  try {
    const { heads, report } = await checkDraft({ snapshotId }, { via });
    whole.set(isOfNow(heads) ? { value: { snapshotId, liveId: heads.liveId, report } } : {});
  } catch (error) {
    whole.set({ error: describe(error), of: { taskId, snapshotId } });
  }
}

/** What a task's page knows of its faults: what was found of exactly the text shown, or why that is not known. */
export type Found =
  | { readonly state: "found"; readonly report: TaskReport; readonly elsewhere: number }
  | { readonly state: "reading" | "unchecked" | "unsaved" };

interface Checks {
  readonly check: DraftCheck | undefined;
  readonly checked: Checked | undefined;
  /** Of the draft that is shown, or none while another one is selected. */
  readonly heads: { readonly draftId: string; readonly liveId: string } | undefined;
}

/** The reports of the draft as it is now, by the check that follows a save and by one of the whole draft. */
function currentReports({ check, checked, heads }: Checks) {
  const isOfShown = (snapshotId: string, liveId?: string) => heads?.draftId === snapshotId && heads.liveId === liveId;
  const last = check?.last;
  const isLast = last?.isCurrent && isOfShown(last.scope.snapshotId, check?.heads.liveId);
  const isWhole = checked && isOfShown(checked.snapshotId, checked.liveId);
  return [...(isLast ? [last.report] : []), ...(isWhole ? [checked.report] : [])];
}

const countOf = ({ findings, omittedFindings }: TaskReport) => findings.length + omittedFindings;

/**
 * What is known of the faults of one task. No report is of what is not saved yet, nor of a version that was saved and is
 * not read yet: `versionId` is the one that the draft is shown with.
 */
export function foundOf(taskId: string, session: SessionState, versionId: string | undefined, checks: Checks): Found {
  const { edits } = session;
  if (isDirty(edits)) {
    return { state: isBeingSaved(session) ? "reading" : "unsaved" };
  }
  if (checks.heads === undefined || versionId !== edits.original.versionId) {
    return { state: "reading" };
  }
  for (const { tasks } of currentReports(checks)) {
    const report = tasks.find(each => each.taskId === taskId);
    if (report) {
      const others = tasks.filter(each => each !== report);
      return { state: "found", report, elsewhere: others.reduce((sum, other) => sum + countOf(other), 0) };
    }
  }
  return { state: checks.check === undefined || checks.check.pending ? "reading" : "unchecked" };
}

/** The checks that failed, each with what asks for the same one again. */
function useFailures(taskId: string, draftId: string | undefined) {
  const following = followingCheck.useSnapshot().error;
  const { error, of } = whole.store.useSnapshot();
  const isOfPage = of?.taskId === taskId && of.snapshotId === draftId;
  return [
    ...(following === undefined ? [] : [{ error: following, onRetry: () => void followingCheck.refresh() }]),
    ...(error !== undefined && isOfPage ? [{ error, onRetry: () => void checkWhole(taskId) }] : []),
  ];
}

/** What the faults of the draft that is shown are known by. */
function useChecks(shown: Members | undefined): Checks {
  const check = followingCheck.useSnapshot().value;
  const checked = whole.store.useSnapshot().value;
  const heads = workspace.useSnapshot().value?.heads;
  return { check, checked, heads: heads?.draftId === shown?.snapshotId ? heads : undefined };
}

/** What is known of the faults of a task. */
export function useFound(taskId: string, session: SessionState) {
  const shown = draft.useSnapshot().value;
  const checks = useChecks(shown);
  return {
    found: foundOf(taskId, session, shown?.tasks.get(taskId)?.versionId, checks),
    isAsked: whole.store.useSnapshot().isAsked ?? false,
    failures: useFailures(taskId, shown?.snapshotId),
  };
}

/** What is wrong, after the tool that it is of. The code stands beside a message that quotes what is not told. */
export const faultText = ({ alias, code, message }: CheckFinding) =>
  (alias === undefined ? "" : alias + ": ") + message + (message.includes("'…'") ? " " + code : "");

const lineText = (finding: CheckFinding) =>
  (finding.line === undefined ? "" : "Line " + String(finding.line) + ": ") + faultText(finding);

/** What is wrong with one field: of the tools, with one of them, or with none alone. */
export function findingsOf(found: Found, key: keyof TaskValues, alias?: string): readonly CheckFinding[] {
  const findings = found.state === "found" ? found.report.findings : [];
  return findings.filter(each => each.field === key && each.alias === alias);
}

/** Findings in words, if there is any. */
export const findingsText = (findings: readonly CheckFinding[]) =>
  findings.length > 0 ? findings.map(lineText).join("; ") : undefined;

export const errorsOf = (...of: Parameters<typeof findingsOf>) => findingsText(findingsOf(...of));

const placeNames: Readonly<Record<string, string | undefined>> = fieldLabels;

/** Where a finding is: the name that the page has for its field. */
export const placeText = ({ field = "", line }: CheckFinding) =>
  (placeNames[field] ?? "Task") + (line === undefined ? "" : ":" + String(line));
