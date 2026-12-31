import type { AuthoredField, CaseField } from "../commands/bounds.js";
import { type CaseOriginal, type Discard, isDiscard, type Original, type SaveRequest } from "../commands/request.js";
import { memberKey } from "../commands/parse.js";
import type { ObjectId, VersionId } from "../identity/ids.js";

import type { SavedMembers } from "./membership.js";
import type { Heads, Observed } from "./observed.js";

type Subject = { readonly taskId: ObjectId } | { readonly caseId: string };

/** The first thing that is not as the author saw it, or that the edits cannot be applied to as it is. */
export type FailedPrecondition =
  | {
      readonly precondition: "draftSeq" | "codeSeq" | "draftId" | "liveId";
      readonly expected: string;
      readonly actual: string;
    }
  | (Subject & {
      readonly precondition: "version" | "read" | "liveVersion";
      /** Null for a member that is not there. */
      readonly expected: VersionId | null;
      readonly actual: VersionId | null;
    })
  | { readonly precondition: "absentName"; readonly name: string; readonly actual: ObjectId }
  | {
      readonly precondition: "absentCaseName";
      readonly taskId: ObjectId;
      readonly name: string;
      readonly actual: string;
    }
  | { readonly precondition: "caseInventory"; readonly taskId: ObjectId; readonly actual: readonly CaseOriginal[] }
  | {
      readonly precondition: "oneMatch";
      readonly taskId: ObjectId;
      /** Its place among the edits. */
      readonly edit: number;
      readonly matches: number;
    }
  /** The edit leaves this text of its member, or the texts of a case up to this one, larger than any that is saved. */
  | {
      readonly precondition: "textBytes";
      readonly edit: number;
      readonly field: AuthoredField | CaseField;
    };

const versionsOf = ({ tasks, cases }: SavedMembers): ReadonlyMap<string, VersionId> =>
  new Map<string, VersionId>([
    ...tasks.map(({ id, version }) => [memberKey({ taskId: id }), version] as const),
    ...cases.map(({ id, version }) => [memberKey({ caseId: id }), version] as const),
  ]);

const subjectOf = (member: Original | Discard): Subject =>
  "caseId" in member ? { caseId: member.caseId } : { taskId: member.taskId };

type Failed = FailedPrecondition | undefined;

function firstFailed<Item>(items: readonly Item[], check: (item: Item) => Failed): Failed {
  for (const item of items) {
    const failed = check(item);
    if (failed) {
      return failed;
    }
  }
  return undefined;
}

function staleHead({ draftSeq, codeSeq, edits }: SaveRequest, heads: Heads): Failed {
  if (heads.codeSeq !== BigInt(codeSeq)) {
    return { precondition: "codeSeq", expected: codeSeq, actual: String(heads.codeSeq) };
  }
  const [edit] = edits;
  const isWhole = edit?.op === "discardDraft";
  if (isWhole ? heads.draftSeq !== BigInt(draftSeq) : heads.draftSeq < BigInt(draftSeq)) {
    return { precondition: "draftSeq", expected: draftSeq, actual: String(heads.draftSeq) };
  }
  return isWhole
    ? firstFailed(["draftId", "liveId"] as const, head =>
        heads[head] === edit[head] ? undefined : { precondition: head, expected: edit[head], actual: heads[head] },
      )
    : undefined;
}

function staleMember({ versions, reads, edits }: SaveRequest, { draft, live }: Observed): Failed {
  const inDraft = versionsOf(draft);
  const inLive = versionsOf(live);
  const listed = new Set(versions.map(memberKey));
  const discards = edits.filter(isDiscard);
  const missing = discards.filter(edit => !listed.has(memberKey(edit)));
  const stale = (
    precondition: "read" | "version" | "liveVersion",
    member: Original | Discard,
    expected: VersionId | null,
  ): Failed => {
    const actual = (precondition === "liveVersion" ? inLive : inDraft).get(memberKey(member)) ?? null;
    return actual === expected ? undefined : { precondition, ...subjectOf(member), expected, actual };
  };
  return (
    firstFailed(reads, read => stale("read", read, read.versionId)) ??
    firstFailed(versions, one => stale("version", one, one.versionId)) ??
    firstFailed(missing, edit => stale("version", edit, null)) ??
    firstFailed(discards, edit => stale("liveVersion", edit, edit.liveVersionId))
  );
}

function takenName({ absentNames }: SaveRequest, { draft }: Observed): Failed {
  const holders = new Map(draft.tasks.map(({ id, name }) => [name, id]));
  return firstFailed(absentNames, name => {
    const actual = holders.get(name);
    return actual === undefined ? undefined : { precondition: "absentName", name, actual };
  });
}

function staleInventory({ edits }: SaveRequest, { draft }: Observed): Failed {
  return firstFailed(edits, edit => {
    if (!("cases" in edit)) {
      return undefined;
    }
    const { taskId } = edit;
    const actual = draft.cases
      .filter(member => member.taskId === taskId)
      .map(({ id, version }) => ({ caseId: id, versionId: version }));
    const seen = new Map(edit.cases.map(({ caseId, versionId }) => [caseId, versionId]));
    const isSame =
      seen.size === actual.length && actual.every(({ caseId, versionId }) => seen.get(caseId) === versionId);
    return isSame ? undefined : { precondition: "caseInventory", taskId, actual };
  });
}

/**
 * The first precondition of the request that what is observed does not meet. That it meets them all does not show that
 * nothing was changed and changed back, which only the sequences of the last changes can.
 */
export const failedPrecondition = (request: SaveRequest, observed: Observed): FailedPrecondition | undefined =>
  staleHead(request, observed.heads) ??
  staleMember(request, observed) ??
  takenName(request, observed) ??
  staleInventory(request, observed);
