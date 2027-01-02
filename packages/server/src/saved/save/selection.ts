import type { Queryable } from "../../store/queryable.js";
import type { PostgresStores } from "../../store/open/postgres.js";
import { type HeadsAndCheck, pendingCheck } from "../../store/saved/draft/check.js";
import { lockHeads, type WorkspaceHeads } from "../../store/saved/draft/heads.js";
import { type Command, findCommand, type SentCommand, type SettledCommand } from "../../store/saved/receipts/store.js";
import type { SaveCommand } from "../commands/accept.js";

import type { SaveContext } from "./observed.js";
import type { SaveOutcome } from "./outcome.js";
import { decodeResult } from "./result.js";

/** What a save is carried out with. */
export interface Saving {
  readonly decide: PostgresStores["decide"];
  /** Reads of the same primary that wait for no decision. */
  readonly reads: Queryable;
  /** The installation's key, from `requireReceiptKey`. */
  readonly receiptKey: Uint8Array;
  /** Whether the principal may save, by what `session` reads in its transaction. */
  readonly maySave: (session: Queryable, principal: string) => Promise<boolean>;
  /** What checks go by besides the draft, by what `session` reads in its transaction. */
  readonly contextOf: (session: Queryable) => Promise<SaveContext>;
  /**
   * Hears that a save has committed, so that its check can begin, and also where a command that was carried out before is
   * sent again. Nothing waits for what it starts, and it must not throw.
   */
  readonly onSaved: () => void;
}

/** What is selected while a decision holds the workspace, for a command that nothing was decided about. */
export interface Selection {
  readonly heads: WorkspaceHeads;
  readonly context: SaveContext;
}

/** The epoch is the locked one, never what the request says. */
export const receiptCommand = ({ receipt }: SaveCommand, { restoreEpoch }: WorkspaceHeads): Command => ({
  ...receipt,
  restoreEpoch,
});

/** What the receipts say, with the heads and the check as they are now. */
export function settledOutcome(
  { requestId, principal }: Omit<SentCommand, "restoreEpoch">,
  { heads, check }: HeadsAndCheck,
  settled: SettledCommand,
): SaveOutcome {
  if (settled.status === "pending") {
    return { state: "pending", requestId, heads };
  }
  if (settled.status !== "finished") {
    return { state: "refused", requestId, reason: settled.status };
  }
  const result = decodeResult(settled.result);
  return { state: "completed", requestId, actor: principal, result, heads, check };
}

/** An epoch or an installation that is not this one's says nothing of the receipts here. */
async function rejection(session: Queryable, saving: Saving, command: SaveCommand, heads: WorkspaceHeads) {
  const { request, receipt } = command;
  if (request.installationId !== heads.installationId) {
    return "installation";
  }
  if (request.restoreEpoch !== heads.restoreEpoch) {
    return "restoreEpoch";
  }
  return (await saving.maySave(session, receipt.principal)) ? undefined : "unauthorized";
}

/**
 * Lock the workspace, and answer what is already decided about the command, or else what is selected now. A receipt is
 * asked for before anything is said of the draft, but only once the sender may know of it.
 */
export async function select(
  session: Queryable,
  saving: Saving,
  command: SaveCommand,
): Promise<Selection | SaveOutcome> {
  const heads = await lockHeads(session);
  const reason = await rejection(session, saving, command, heads);
  if (reason) {
    return { state: "refused", requestId: command.receipt.requestId, reason };
  }
  const found = await findCommand(session, saving.receiptKey, receiptCommand(command, heads));
  if (found.status !== "unseen") {
    return settledOutcome(command.receipt, { heads, check: await pendingCheck(session) }, found);
  }
  return { heads, context: await saving.contextOf(session) };
}

/** Whether what was prepared on `selected` can still be stored. */
export const isCurrent = ({ heads, context }: Selection, selected: Selection) =>
  heads.draftId === selected.heads.draftId &&
  heads.liveId === selected.heads.liveId &&
  heads.draftSeq === selected.heads.draftSeq &&
  heads.codeSeq === selected.heads.codeSeq &&
  heads.labelSeq === selected.heads.labelSeq &&
  context.contextId === selected.context.contextId;
