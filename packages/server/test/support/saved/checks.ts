import { onTestFinished } from "vitest";

import { savedChecks, type SavedCheckOptions } from "../../../src/saved/check/open.js";
import type { CheckFinding, CheckReport, CheckResult } from "../../../src/saved/check/result.js";
import type { CheckEvidence, EvidenceCodec } from "../../../src/saved/check/run/evidence.js";
import { requiredCases, requiredTasks } from "../../../src/saved/check/scope.js";
import type { CheckSubject } from "../../../src/saved/check/subject.js";
import type { ObjectId } from "../../../src/saved/identity/ids.js";
import type { Saving } from "../../../src/saved/save/selection.js";
import { readFeedback } from "../../../src/store/saved/validation/feedback.js";
import type { decisions } from "../durable/decisions.js";

import { checkingWorkspace } from "./checking.js";
import { heldCalls } from "./held-calls.js";

/** Evidence as plain JSON text, in place of the form it will be kept in. */
export const plainEvidence: EvidenceCodec = {
  encode: evidence => Buffer.from(JSON.stringify({ form: 1, ...evidence })),
  decode: bytes => {
    const { form, ...evidence } = JSON.parse(Buffer.from(bytes).toString()) as CheckEvidence & {
      readonly form: number;
    };
    if (form !== 1) {
      throw new Error("Another form");
    }
    return evidence;
  },
};

/** A checker that keeps every subject until the test answers it. */
export function heldChecker() {
  const { ask, requests, ...held } = heldCalls<CheckSubject, CheckResult>();
  return { ...held, subjects: requests, check: ask };
}

const none = { findings: [], omitted: 0 };
const finding: CheckFinding = { code: "broken", message: "It cannot be used", field: "tools" };

/** A report on exactly what the scope reaches, with a finding for each of `broken` that is among it. */
export function reportOn(subject: CheckSubject, broken: readonly (ObjectId | undefined)[] = []): CheckReport {
  return {
    tasks: requiredTasks(subject).map(taskId => ({
      ...{ taskId, isLocalComplete: true, blockedBy: [], unresolved: [], omitted: 0 },
      findings: broken.includes(taskId) ? [finding] : [],
    })),
    cases: requiredCases(subject).map(caseId => ({ caseId, ...none })),
    workspace: none,
  };
}

export const checkedAs = (subject: CheckSubject, broken?: readonly (ObjectId | undefined)[]): CheckResult => ({
  state: "checked",
  attemptId: subject.attemptId,
  report: reportOn(subject, broken),
});

/** A checker that answers at once. */
export const checker =
  (...broken: (ObjectId | undefined)[]) =>
  (subject: CheckSubject) =>
    Promise.resolve(checkedAs(subject, broken));

export async function checkWorkspace(url: string, opening: Pick<ReturnType<typeof decisions>, "openStores">) {
  const workspace = await checkingWorkspace(url, opening);
  const { rules, rowsOf, bootstrapValidation, pool } = workspace;
  const failures: unknown[] = [];

  /** The checks of a server, that of `saving`. Their feed is closed with the test. */
  const checks = (
    check: SavedCheckOptions["check"],
    { saving = workspace.saving, ...options }: Partial<SavedCheckOptions> & { readonly saving?: Saving } = {},
  ) => {
    const opened = savedChecks({
      decide: saving.decide,
      reads: saving.reads,
      rules,
      prepare: () => Promise.resolve(),
      check,
      evidence: plainEvidence,
      onFailure: cause => failures.push(cause),
      ...options,
    });
    onTestFinished(() => {
      opened.draft.close();
    });
    return opened;
  };

  return {
    ...workspace,
    checks,
    failures,
    feedback: () => readFeedback(pool),
    /** What checks have proven, without the empty one that the installation started with. */
    evidence: async () =>
      (await rowsOf("SELECT * FROM quasit_validation")).filter(({ id }) => id !== bootstrapValidation),
  };
}

/** For a request whose caller stays. */
export const staying = (): AbortSignal => new AbortController().signal;
