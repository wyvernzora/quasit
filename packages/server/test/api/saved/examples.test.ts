import { expect, it } from "vitest";

import * as examples from "../../support/saved/examples.js";
import {
  coherentRead,
  noMatch,
  overlappingMatches,
  pendingReceipt,
  publish,
  publishRetry,
  receiptRecovery,
  saveBesideUnrelatedError,
  saveBreakingCaller,
  selectedCase,
  staleRead,
} from "../../support/saved/examples.js";

/** Every place `part` starts at, so candidates that overlap all count. */
const matchesOf = (text: string, part: string) =>
  text.split("").filter((_, start) => text.startsWith(part, start)).length;

it("reads everything from one observation", () => {
  const { given, request, expected } = coherentRead;
  expect(expected.heads).toEqual(given.heads);
  expect(expected.tasks).toEqual(given.tasks.filter(({ taskId }) => request.taskIds.some(id => id === taskId)));
  const asked: readonly string[] = request.caseIds;
  expect(expected.cases).toEqual(given.cases.filter(({ caseId }) => asked.includes(caseId)));
  const taken: readonly string[] = given.tasks.map(({ name }) => name);
  expect(expected.absentNames).toEqual(request.names.filter(name => !taken.includes(name)));
});

it("gives the commands of one read its window, and each a nonce of its own", () => {
  const ids = [saveBreakingCaller, staleRead, noMatch, overlappingMatches].map(({ request }) => request.requestId);
  const parts = ids.map(id => id.split("."));
  expect(parts.map(([window]) => window)).toEqual(ids.map(() => coherentRead.expected.requestWindow));
  expect(new Set(parts.map(([, nonce]) => nonce)).size).toBe(ids.length);
});

it("gives each command a whole ID of its own, which its response and its receipts carry", () => {
  const commands = [saveBreakingCaller, saveBesideUnrelatedError, staleRead, noMatch, overlappingMatches, publish];
  for (const { request, expected } of [...commands, publishRetry, receiptRecovery, pendingReceipt]) {
    expect(expected.requestId).toBe(request.requestId);
  }
  const ids = commands.map(({ request }) => request.requestId);
  for (const id of ids) {
    expect(id).toMatch(/^w\d+\.n\d+$/);
  }
  expect(new Set(ids).size).toBe(ids.length);
});

it("replaces the one match with the literal text", () => {
  const { given, request, expected } = saveBreakingCaller;
  const [{ oldText, newText }] = request.edits;
  const [{ source }] = given.tasks;
  expect(matchesOf(source, oldText)).toBe(1);
  expect(expected.result.tasks[0].source).toBe(source.split(oldText).join(newText));
  expect(source.replace(oldText, newText)).not.toBe(expected.result.tasks[0].source);
});

it.each([
  ["with a direct caller", saveBreakingCaller],
  ["without a caller", saveBesideUnrelatedError],
])("checks a changed task %s, and nothing else", (_, { given, expected }) => {
  const [{ taskId, name }] = expected.result.tasks;
  const callers = given.tasks.filter(({ source }) => source.includes(`tools.${name}(`));
  expect(expected.check.scope.taskIds).toEqual([taskId, ...callers.map(caller => caller.taskId)]);
});

interface Versioned {
  readonly taskId: string;
  readonly caseId?: string;
  readonly versionId?: string;
  readonly taskVersionId?: string;
  readonly caseVersionId?: string;
}

it("names each version under the one task or case that owns it", () => {
  const owners = new Map<string, Set<string>>();
  const own = (version: string | undefined, ...owner: (string | undefined)[]) => {
    if (version !== undefined) {
      owners.set(version, (owners.get(version) ?? new Set()).add(owner.join(" ")));
    }
  };
  JSON.stringify(examples, (_, value: Versioned | null) => {
    own(value?.versionId, value?.taskId, value?.caseId);
    own(value?.taskVersionId, value?.taskId, undefined);
    own(value?.caseVersionId, value?.taskId, value?.caseId);
    return value;
  });
  expect(owners.size).toBeGreaterThan(0);
  expect([...owners].filter(([, { size }]) => size > 1)).toEqual([]);
});

it("names the stale read, and leaves the Draft as it was", () => {
  const { given, request, expected } = staleRead;
  const [read] = request.reads;
  const [current, edited] = given.tasks;
  expect(request.versions[0].versionId).toBe(edited.versionId);
  expect(matchesOf(edited.source, request.edits[0].oldText)).toBe(1);
  expect(current.versionId).not.toBe(read.versionId);
  expect(expected.failed).toEqual({
    precondition: "read",
    taskId: current.taskId,
    expected: read.versionId,
    actual: current.versionId,
  });
  expect(expected.heads).toEqual(given.heads);
});

it.each([
  ["no match", noMatch, 0, 0],
  ["two overlapping matches", overlappingMatches, 2, 1],
])("names the edit with %s, and leaves the Draft as it was", (_, { given, request, expected }, matches, apart) => {
  const edited = request.edits.map(({ taskId, oldText }) => {
    const source = given.tasks.find(task => task.taskId === taskId)?.source ?? "";
    return { matches: matchesOf(source, oldText), apart: source.split(oldText).length - 1 };
  });
  expect(edited).toEqual([
    { matches: 1, apart: 1 },
    { matches, apart },
  ]);
  expect(expected.code).toBe("conflict");
  expect(expected.failed).toEqual({ precondition: "oneMatch", taskId: "t1", edit: 1, matches });
  expect(expected.heads).toEqual(given.heads);
});

it("checks a save for its own tasks, which certifies no publication beside an unrelated error", () => {
  const { given, expected } = saveBesideUnrelatedError;
  const { scope, state, diagnostics, snapshotId } = expected.check;
  expect({ state, diagnostics, snapshotId }).toEqual({ state: "passed", diagnostics: [], snapshotId: "d43" });
  expect(scope.kind).not.toBe(publish.given.review.check.scope.kind);
  expect(scope.taskIds).not.toContain(given.diagnostics[0].subject.taskId);
  expect(JSON.stringify(expected)).not.toContain("reviewId");
});

it("advances the sequence of the Draft on a save, and that of the code on a publication", () => {
  const history = [coherentRead, saveBreakingCaller, saveBesideUnrelatedError, publish, publishRetry];
  const sequences = history.map(({ expected: { heads } }) => [heads.draftSeq, heads.codeSeq, heads.visibleSeq]);
  expect(publish.given.heads).toEqual(saveBesideUnrelatedError.expected.heads);
  expect(sequences).toEqual([
    ["41", "41", "41"],
    ["42", "41", "42"],
    ["43", "41", "43"],
    ["43", "42", "44"],
    ["44", "43", "46"],
  ]);
});

it("tests the versions that were selected", () => {
  const { given, request, expected } = selectedCase;
  const { taskVersionId, caseVersionId } = request.test;
  expect(given.tasks.map(({ versionId }) => versionId)).toContain(taskVersionId);
  expect(given.cases.map(({ versionId }) => versionId)).toContain(caseVersionId);
  expect(expected.check.scope).toEqual({ kind: "test", ...request.test });
});

it("publishes the reviewed candidate, not the Draft that was saved since", () => {
  const { given, request, expected } = publish;
  expect(request.reviewId).toBe(given.review.reviewId);
  expect(request.candidate).toEqual(given.review.candidate);
  const { snapshotId, contextId } = given.review.check;
  expect({ snapshotId, contextId, liveId: given.heads.liveId }).toEqual(given.review.candidate);
  expect(expected.result.snapshotId).toBe(request.candidate.snapshotId);
  const { liveId, visibleSeq } = expected.result;
  expect(expected.heads).toMatchObject({ draftId: given.heads.draftId, liveId, visibleSeq });
  const saved = [saveBreakingCaller, saveBesideUnrelatedError].flatMap(({ expected: { result } }) =>
    result.tasks.map(({ taskId }) => taskId),
  );
  expect(saved).not.toContain(given.review.changedTaskIds[0]);
});

it("answers a retry with the original activation beside the current Live", () => {
  expect(publishRetry.request).toEqual(publish.request);
  for (const { given, expected } of [publishRetry, receiptRecovery]) {
    expect(expected.result).toEqual(publish.expected.result);
    expect(expected.heads).toEqual(given.heads);
    expect(expected.heads.liveId).not.toBe(expected.result.liveId);
  }
});

it("answers a pending command under its own ID, without a result", () => {
  const { given, request, expected } = pendingReceipt;
  expect(request.requestId).toBe(given.pending.requestId);
  expect(expected).toEqual({ state: "pending", requestId: request.requestId, heads: given.heads });
});
