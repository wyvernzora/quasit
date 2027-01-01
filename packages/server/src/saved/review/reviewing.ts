import type { PostgresStores } from "../../store/open/postgres.js";
import type { Queryable } from "../../store/queryable.js";
import { lockHeads, type WorkspaceHeads } from "../../store/saved/draft/heads.js";
import { type Command, findCommand, type SettledCommand } from "../../store/saved/receipts/store.js";
import type { CheckRules } from "../check/rules.js";
import type { SelectionChecks } from "../check/selection/checks.js";

import type { Accepted } from "./command.js";

/** A result of a case that is stored already, and what exactly it is a result of. */
export interface CaseResult {
  readonly caseId: string;
  readonly versionId: string;
  readonly snapshotId: string;
  readonly contextId: string;
  readonly outcome: "passed" | "failed" | "unsupported" | "incomplete";
  /** Opaque. A finished review keeps it, also once the result itself is deleted. */
  readonly resultId: string;
}

/** What selections are reviewed and made live with. */
export interface Reviewing {
  readonly decide: PostgresStores["decide"];
  /** Reads of the same primary that wait for no decision. */
  readonly reads: Queryable;
  /** The installation's key, from `requireReceiptKey`. */
  readonly receiptKey: Uint8Array;
  /** Whoever reviews also needs to be allowed to have the candidate checked. */
  readonly rules: CheckRules;
  /** Whether the principal may make other code live, by what `session` reads in its transaction. */
  readonly mayPublish: (session: Queryable, principal: string) => Promise<boolean>;
  readonly checks: Pick<SelectionChecks, "check">;
  /** What is stored of these cases for this review. It executes nothing, however often it is asked. */
  readonly caseResults: (asked: {
    readonly reviewId: string;
    readonly snapshotId: string;
    readonly caseIds: readonly string[];
  }) => Promise<readonly CaseResult[]>;
}

/** What the lock of the workspace shows a command that nothing was decided about. */
interface Undecided {
  readonly status: "unseen";
  readonly heads: WorkspaceHeads;
  /** Under the epoch as it is now, whatever the request says. */
  readonly receipt: Command;
}

export type Lookup =
  Undecided | { readonly status: "unauthorized" } | (SettledCommand & { readonly heads: WorkspaceHeads });

/**
 * Lock the workspace and ask the receipts for the command, before anything is compared with what is live, which the
 * command itself can have changed. Only one who may publish learns of a receipt.
 */
export async function lookUp(
  session: Queryable,
  { receiptKey, mayPublish }: Pick<Reviewing, "receiptKey" | "mayPublish">,
  { receipt }: Accepted<unknown>,
): Promise<Lookup> {
  const heads = await lockHeads(session);
  if (!(await mayPublish(session, receipt.principal))) {
    return { status: "unauthorized" };
  }
  const command = { ...receipt, restoreEpoch: heads.restoreEpoch };
  const found = await findCommand(session, receiptKey, command);
  return found.status === "unseen" ? { status: found.status, heads, receipt: command } : { ...found, heads };
}

/** What a caller learns of a command for which `lookUp` is asked. Only `completed` is stored. */
export type CommandOutcome<Result, Refusal> =
  /** The heads are as they are now. */
  | {
      readonly state: "completed";
      readonly requestId: string;
      readonly result: Result;
      readonly heads: WorkspaceHeads;
    }
  | { readonly state: "pending"; readonly requestId: string; readonly heads: WorkspaceHeads }
  | {
      readonly state: "refused";
      readonly requestId: string;
      readonly reason: "unauthorized" | Exclude<SettledCommand["status"], "pending" | "finished"> | Refusal;
    };

/** What is decided about a command already, whatever became of it. */
export const outcomeOf =
  <Result>(decode: (bytes: Uint8Array) => Result) =>
  (requestId: string, found: Exclude<Lookup, { status: "unseen" }>): CommandOutcome<Result, never> => {
    if (found.status === "pending") {
      return { state: "pending", requestId, heads: found.heads };
    }
    return found.status === "finished"
      ? { state: "completed", requestId, result: decode(found.result), heads: found.heads }
      : { state: "refused", requestId, reason: found.status };
  };
