import { isDeepStrictEqual } from "node:util";

import type { Queryable } from "../../store/queryable.js";
import { selectOperation } from "../../store/saved/draft/heads.js";
import { type LockedGenerations, lockGenerations } from "../../store/saved/operations/generations.js";
import { databaseNow } from "../../store/saved/operations/live.js";
import { appendOperation, insertSettings } from "../../store/saved/operations/write.js";
import { finishCommand, startCommand } from "../../store/saved/receipts/store.js";
import { postgresSecretStore } from "../../store/secrets/store.js";
import { contextIdOf } from "../check/context.js";

import type { OperationCommand } from "./command/accept.js";
import { encodeOperationResult, type OperationOutcome, type OperationResult } from "./outcome.js";
import type { ReadyOperation } from "./propose.js";
import { type LiveSelection, type Operating, receiptCommand, select, settledOutcome } from "./selection.js";
import { decodeSettings } from "./settings/form.js";

/** Whether what was decided on, beside what is live, is still so. */
async function isCurrent(session: Queryable, { contextOf }: Operating, held: readonly string[], ready: ReadyOperation) {
  if (!isDeepStrictEqual(held, ready.held)) {
    return false;
  }
  const { id, digest } = ready.settings;
  const context = { ...(await contextOf(session, decodeSettings(ready.settings))), settings: { id, digest } };
  return contextIdOf(context) === ready.contextId;
}

async function storeSecrets(session: Queryable, { sealed, moves }: ReadyOperation, at: number) {
  const secrets = postgresSecretStore(session, () => at);
  for (const [name, value] of sealed) {
    await secrets.set(name, value);
  }
  for (const { name } of moves.secrets.filter(({ deleted }) => deleted)) {
    await secrets.delete(name);
  }
}

/** Write all of the change. The caller holds the workspace and every counter that moves. */
async function store(
  session: Queryable,
  { live, heads }: LiveSelection,
  ready: ReadyOperation,
  {
    actor,
    generations,
    at,
  }: {
    readonly actor: string;
    readonly generations: LockedGenerations;
    readonly at: number;
  },
) {
  const { settings, seq, evidence, result } = ready;
  await storeSecrets(session, ready, at);
  if (ready.isOther) {
    await insertSettings(session, settings);
  }
  await appendOperation(session, {
    ...{ activationId: result.activationId, seq, predecessorId: heads.liveId, activatedAt: at, actor, evidence },
    ...{ snapshotId: live.snapshotId, settingsId: settings.id },
  });
  await generations.advance(at);
  return selectOperation(session, result.activationId);
}

/**
 * Make the change in one transaction that holds the workspace, then the counters of automations, of access and of
 * secrets. The counters are only ever locked under the workspace, so nobody waits for them. Once the receipt is
 * written, whatever fails has to reject, so that all is rolled back with it.
 */
export async function commitOperation(
  session: Queryable,
  operating: Operating,
  command: OperationCommand,
  ready: ReadyOperation,
): Promise<OperationOutcome> {
  const present = await select(session, operating, command);
  if ("state" in present) {
    return present;
  }
  const { requestId, principal: actor } = command.receipt;
  const generations = await lockGenerations(session, ready.moves);
  const at = await databaseNow(session);
  if (at >= ready.evidence.expiresAt || !(await isCurrent(session, operating, present.held, ready))) {
    return { state: "unavailable", requestId, reason: "context_changed" };
  }
  const receipt = receiptCommand(command, present.heads);
  const started = await startCommand(session, operating.receiptKey, receipt);
  if (started.status !== "started") {
    return settledOutcome(command.receipt, present.heads, started);
  }
  const heads = await store(session, present, ready, { actor, generations, at });
  const result: OperationResult = { ...ready.result, activatedAt: at };
  await finishCommand(session, receipt, encodeOperationResult(result));
  return { state: "completed", requestId, actor, result, heads };
}
