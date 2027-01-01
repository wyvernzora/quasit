import { randomUUID } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import type { Transaction } from "../../durable/admission/transaction.js";
import type { Queryable } from "../../store/queryable.js";
import { lockHeads } from "../../store/saved/draft/heads.js";
import { findCommand, finishCommand, type SettledCommand, startCommand } from "../../store/saved/receipts/store.js";

import { admitStart } from "./admit.js";
import type { StartCommand } from "./command/accept.js";
import { decodeStartResult, encodeStartResult, type StartOutcome, type StartResult } from "./outcome.js";
import { prepareStart } from "./prepare.js";
import type { Admitting, PreparedStart, RequestedStart } from "./start.js";

/** What a request to start a run is carried out with. */
export interface Requesting extends Admitting {
  /** `inTransaction`, on the session that holds the server's lock. */
  readonly transact: <Result>(work: (transaction: Transaction) => Promise<Result>) => Promise<Result>;
  /** The installation's key, from `requireReceiptKey`. */
  readonly receiptKey: Uint8Array;
  /** Whether the actor may start this, and give a test what it asks for. It reads with `session`, in its transaction. */
  readonly mayStart: (session: Queryable, actor: string, start: RequestedStart) => Promise<boolean>;
}

/** The bytes that a retry is compared by, which nobody else can change meanwhile. */
const withOwnBytes = ({ receipt, request }: StartCommand): StartCommand => ({
  request,
  receipt: {
    ...receipt,
    preconditions: Uint8Array.from(receipt.preconditions),
    intent: Uint8Array.from(receipt.intent),
  },
});

/** How often a run is prepared before its request is left for another time, since what it depends on changed each time. */
const maxPreparations = 3;

/** What the receipts say. */
export function settledOutcome(requestId: string, settled: SettledCommand): StartOutcome {
  if (settled.status === "pending") {
    return { state: "pending", requestId };
  }
  return settled.status === "finished"
    ? { state: "completed", requestId, result: decodeStartResult(settled.result) }
    : { state: "refused", requestId, reason: settled.status };
}

/** Lock the workspace, and answer what is already decided about the request, or nothing if it can be carried out. */
async function decided(session: Queryable, requesting: Requesting, command: StartCommand) {
  const { request, receipt } = command;
  const { requestId, principal } = receipt;
  const { installationId, restoreEpoch } = await lockHeads(session);
  const refused = (reason: Extract<StartOutcome, { state: "refused" }>["reason"]): StartOutcome => ({
    ...{ state: "refused", requestId, reason },
  });
  if (request.installationId !== installationId) {
    return refused("installation");
  }
  if (request.restoreEpoch !== restoreEpoch) {
    return refused("restoreEpoch");
  }
  if (!(await requesting.mayStart(session, principal, request.start))) {
    return refused("unauthorized");
  }
  const found = await findCommand(session, requesting.receiptKey, { ...receipt, restoreEpoch });
  return found.status === "unseen" ? undefined : settledOutcome(requestId, found);
}

/** Queue the run with the receipt of its request. Nothing is written before the run is, so that no refusal keeps anything. */
async function carryOut(transaction: Transaction, requesting: Requesting, command: StartCommand, run: PreparedStart) {
  const { db } = transaction;
  const { receipt, request } = command;
  const { requestId } = receipt;
  const earlier = await decided(db, requesting, command);
  if (earlier) {
    return earlier;
  }
  const { state } = await admitStart(transaction, requesting, run);
  if (state !== "admitted") {
    return { state: "unavailable", requestId, reason: state } as const;
  }
  // The epoch is the one that was just found to be the locked one.
  const stored = { ...receipt, restoreEpoch: request.restoreEpoch };
  const started = await startCommand(db, requesting.receiptKey, stored);
  if (started.status !== "started") {
    throw new QuasitError(codes.unavailable, "The window of the request closed as its run was queued");
  }
  const result: StartResult = { form: 1, runId: run.admission.id };
  await finishCommand(db, stored, encodeStartResult(result));
  return { state: "completed", requestId, result } as const;
}

/** Nothing if what the run was prepared for is no longer so. */
async function startOnce(requesting: Requesting, command: StartCommand): Promise<StartOutcome | undefined> {
  const { receipt, request } = command;
  const { requestId, principal: actor } = receipt;
  const prepared = await prepareStart(requesting, randomUUID(), { ...request.start, actor });
  if (prepared.state === "refused") {
    // Another call with the same request can have started the run before what refuses it now.
    const earlier = await requesting.transact(({ db }) => decided(db, requesting, command));
    return earlier ?? { state: "rejected", requestId, refusals: prepared.refusals };
  }
  const outcome = await requesting.transact(transaction => carryOut(transaction, requesting, command, prepared.run));
  return outcome.state === "unavailable" && outcome.reason === "changed" ? undefined : outcome;
}

/**
 * Start a run, once however often the request is sent. The run, what it was admitted by and the receipt come to exist
 * together or not at all.
 *
 * An `UnknownCommitError` comes out as it is, and the lock is lost with it: whether the run was queued can then only be
 * told by whoever holds the lock next, who gives this function the same command. Whenever it rejects otherwise, this
 * call has started nothing.
 */
export async function requestStart(requesting: Requesting, accepted: StartCommand): Promise<StartOutcome> {
  const command = withOwnBytes(accepted);
  const earlier = await requesting.transact(({ db }) => decided(db, requesting, command));
  if (earlier) {
    return earlier;
  }
  for (let prepared = 0; prepared < maxPreparations; prepared += 1) {
    const outcome = await startOnce(requesting, command);
    if (outcome) {
      return outcome;
    }
  }
  return { state: "unavailable", requestId: command.receipt.requestId, reason: "changed" };
}
