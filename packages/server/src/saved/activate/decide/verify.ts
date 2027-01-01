import type { Queryable } from "../../../store/queryable.js";
import { MissingRecords } from "../../../store/saved/draft/contents.js";
import { memberRows } from "../../../store/saved/validation/membership.js";
import { resultIn } from "../../check/answer.js";
import { SavedChecker, type CheckerOptions } from "../../check/checker.js";
import { type CheckContext, contextIdOf } from "../../check/context.js";
import { CheckGrant } from "../../check/grant.js";
import type { ContractSource } from "../../check/read/contracts.js";
import { CheckRefusal } from "../../check/read/refusal.js";
import { type CheckFailure, type CheckReport, type TaskReport, taskVerdict } from "../../check/result.js";
import type { OutstandingEdge } from "../../check/run/evidence.js";
import { memberContents, preparedRun, unreadSubject } from "../../check/run/subject.js";
import type { ObjectId } from "../../identity/ids.js";

import type { Checked } from "./judgement.js";
import type { Rejection } from "./rejection.js";

export interface VerifyOptions extends CheckerOptions {
  readonly mayOperate: (session: Queryable, principal: string) => Promise<boolean>;
}

/** What is to be checked of the live snapshot, beside settings that are only proposed. */
export interface Unverified {
  readonly attemptId: string;
  readonly actor: string;
  readonly snapshotId: string;
  /** Of the proposed settings. */
  readonly context: CheckContext;
  readonly unchecked: readonly Checked[];
  /** The connections that lead where they lead today, as whom they do today. */
  readonly unmoved: ReadonlySet<string>;
}

/** That everything new was found valid, and by which interfaces that were not seen now but before. */
export interface Verification {
  readonly taskIds: readonly string[];
  readonly assumed: readonly OutstandingEdge[];
}

export type VerifyResult =
  | { readonly state: "verified"; readonly verification: Verification }
  | { readonly state: "rejected"; readonly rejections: readonly Rejection[] }
  /** Nothing is known, and it can be tried again. */
  | { readonly state: "unavailable"; readonly reason: CheckFailure };

/** A proposal gives no access. So nobody is asked where a connection would lead only if the change were made. */
const askingOnly = (contracts: ContractSource, unmoved: ReadonlySet<string>): ContractSource => ({
  builtins: (ids, signal) => contracts.builtins(ids, signal),
  connection: (asked, signal) =>
    unmoved.has(asked.id) ? contracts.connection(asked, signal) : Promise.resolve({ state: "unknown" }),
});

const codes = { invalid: "invalid_task", blocked: "blocked_task", incomplete: "unverified_task" } as const;

/** An interface that was seen where the connection still leads will do. One that an author only expects will not. */
const isSeen = ({ unresolved }: TaskReport) => unresolved.every(({ basis }) => basis === "same destination");

function rejectionOf(id: string, report: TaskReport | undefined): Rejection | undefined {
  const verdict = report && taskVerdict(isSeen(report) ? { ...report, unresolved: [] } : report);
  return verdict === "valid" ? undefined : { code: codes[verdict ?? "incomplete"], kind: "task", id };
}

function resultOf({ tasks, workspace }: CheckReport, unchecked: readonly Checked[]): VerifyResult {
  const reports = new Map<string, TaskReport>(tasks.map(report => [report.taskId, report]));
  const rejections: Rejection[] = unchecked.flatMap(({ workflowId, taskIds }) =>
    taskIds.flatMap(id => {
      const rejection = rejectionOf(id, reports.get(id));
      return rejection ? [{ ...rejection, workflowId }] : [];
    }),
  );
  if (workspace.findings.length > 0) {
    rejections.push({ code: "invalid_workspace", kind: "server" });
  }
  if (rejections.length > 0) {
    return { state: "rejected", rejections };
  }
  const taskIds = [...new Set(unchecked.flatMap(checked => checked.taskIds))].sort();
  const assumed = taskIds.flatMap(id =>
    (reports.get(id)?.unresolved ?? []).map(edge => ({ taskId: id as ObjectId, ...edge })),
  );
  return { state: "verified", verification: { taskIds, assumed } };
}

/** What the checker reads is granted to the operator, and is no more than the tasks to check and what these reach. */
async function grantedSubject({ reads, mayOperate }: VerifyOptions, asked: Unverified) {
  const { attemptId, snapshotId, context, unchecked, actor } = asked;
  const changed = [...new Set(unchecked.flatMap(({ taskIds }) => taskIds))] as ObjectId[];
  // The one scope that covers any number of tasks with all that they reach, and no case. It is of no draft.
  const scope = { kind: "save", draft: 0n, coverage: { changed, callers: [] } } as const;
  const execution = { attemptId, snapshotId, contextId: contextIdOf(context), scope };
  const rows = await memberRows(reads, snapshotId);
  if (!rows) {
    throw new MissingRecords();
  }
  const mayCheck = (principal: string) => mayOperate(reads, principal);
  const unread = await CheckGrant.forActor(unreadSubject(execution, rows), actor, mayCheck);
  return unread && preparedRun(execution, rows, await memberContents(reads, unread, rows)).subject;
}

/**
 * Have the checker of saved selections look at what the change lets a workflow do anew. It looks at the live snapshot in
 * the context of the proposed settings, whatever the draft is, and nothing is stored or granted by it.
 */
export async function verify(options: VerifyOptions, asked: Unverified): Promise<VerifyResult> {
  const { mayOperate, reads, contracts, check, limits } = options;
  try {
    const subject = await grantedSubject(options, asked);
    const grant = subject && (await CheckGrant.forActor(subject, asked.actor, actor => mayOperate(reads, actor)));
    if (!grant) {
      return { state: "rejected", rejections: [{ code: "unauthorized" }] };
    }
    const checker = new SavedChecker({
      ...{ reads, check, contracts: askingOnly(contracts, asked.unmoved) },
      ...(limits && { limits }),
    });
    const answer = await checker.check(grant, structuredClone(asked.context));
    const result = structuredClone(resultIn(answer, subject));
    return result?.state === "checked"
      ? resultOf(result.report, asked.unchecked)
      : { state: "unavailable", reason: result?.reason ?? "malformed_answer" };
  } catch (error) {
    if (error instanceof CheckRefusal) {
      return { state: "unavailable", reason: error.reason };
    }
    throw error;
  }
}
