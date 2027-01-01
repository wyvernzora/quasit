import type { PostgresStores } from "../../store/open/postgres.js";
import type { Queryable } from "../../store/queryable.js";
import { lockHeads, type WorkspaceHeads } from "../../store/saved/draft/heads.js";
import { type ActivatedPair, activatedPair, heldSecrets } from "../../store/saved/operations/live.js";
import { type Command, findCommand, type SentCommand, type SettledCommand } from "../../store/saved/receipts/store.js";
import type { CheckContext } from "../check/context.js";
import type { GateCloser } from "../install/gates.js";

import type { OperationCommand } from "./command/accept.js";
import type { VerifyOptions } from "./decide/verify.js";
import { decodeOperationResult, type OperationOutcome } from "./outcome.js";
import type { SavedSettings } from "./settings/form.js";

/** What a change of the settings is carried out with. */
export interface Operating extends VerifyOptions {
  readonly decide: PostgresStores["decide"];
  /** The installation's key, from `requireReceiptKey`. */
  readonly receiptKey: Uint8Array;
  /** What keeps the value of a secret, sealed under its name, as `quasit_secrets` has it. */
  readonly sealSecret: (name: string, value: string) => Promise<string>;
  /**
   * What tasks are checked in where these settings are in force, by what `session` reads in its transaction. They are
   * those that are live or those of a proposal, which gives no access: no server may be asked on its behalf.
   */
  readonly contextOf: (session: Queryable, settings: SavedSettings) => Promise<Omit<CheckContext, "settings" | "test">>;
  /** They close under the number that the activation has if it is stored, before the transaction that makes it. */
  readonly gates: GateCloser;
}

/** What is live while a decision holds the workspace, for a command that nothing was decided about. */
export interface LiveSelection {
  readonly heads: WorkspaceHeads;
  readonly live: ActivatedPair;
  /** The names of the secrets that have a value. */
  readonly held: readonly string[];
}

/** The epoch is the locked one, never what the request says. */
export const receiptCommand = ({ receipt }: OperationCommand, { restoreEpoch }: WorkspaceHeads): Command => ({
  ...receipt,
  restoreEpoch,
});

/** What the receipt says, with the heads as they are now. */
export function settledOutcome(
  { requestId, principal }: Omit<SentCommand, "restoreEpoch">,
  heads: WorkspaceHeads,
  settled: SettledCommand,
): OperationOutcome {
  if (settled.status === "pending") {
    return { state: "pending", requestId, heads };
  }
  if (settled.status !== "finished") {
    return { state: "refused", requestId, reason: settled.status };
  }
  return { state: "completed", requestId, actor: principal, result: decodeOperationResult(settled.result), heads };
}

async function rejection(session: Queryable, operating: Operating, command: OperationCommand, heads: WorkspaceHeads) {
  const { request, receipt } = command;
  if (request.installationId !== heads.installationId) {
    return "installation";
  }
  if (request.restoreEpoch !== heads.restoreEpoch) {
    return "restoreEpoch";
  }
  return (await operating.mayOperate(session, receipt.principal)) ? undefined : "unauthorized";
}

const failedPrecondition = ({ request }: OperationCommand, { liveId, ownerGeneration }: WorkspaceHeads) => {
  if (request.liveId !== liveId) {
    return { precondition: "live", expected: request.liveId } as const;
  }
  return BigInt(request.ownerGeneration) === ownerGeneration
    ? undefined
    : ({ precondition: "ownerGeneration", expected: request.ownerGeneration } as const);
};

/**
 * Lock the workspace, and answer what is already decided about the command, or else what is live. Its receipt is asked
 * for before anything is said of what is live now, since the command itself can have changed that.
 */
export async function select(
  session: Queryable,
  operating: Operating,
  command: OperationCommand,
): Promise<LiveSelection | OperationOutcome> {
  const { requestId } = command.receipt;
  const heads = await lockHeads(session);
  const reason = await rejection(session, operating, command, heads);
  if (reason) {
    return { state: "refused", requestId, reason };
  }
  const found = await findCommand(session, operating.receiptKey, receiptCommand(command, heads));
  if (found.status !== "unseen") {
    return settledOutcome(command.receipt, heads, found);
  }
  const failed = failedPrecondition(command, heads);
  if (failed) {
    return { state: "conflict", requestId, ...failed, heads };
  }
  return { heads, live: await activatedPair(session, heads.liveId), held: await heldSecrets(session) };
}
