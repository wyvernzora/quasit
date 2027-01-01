import { randomUUID } from "node:crypto";

import { parseRequestId, requirePrincipal } from "../../../store/saved/receipts/request-id.js";
import type { Command } from "../../../store/saved/receipts/store.js";
import type { SaveAuthority } from "../../commands/accept.js";
import { freeze } from "../../input/freeze.js";
import type { BodyInput, BodyReader } from "../../input/reader.js";
import { encodeFields } from "../../save/fields.js";

import { parseOperation, type ParsedOperation } from "./parse.js";
import { OperationRefusal } from "./refusal.js";
import type { OperationRequest } from "./request.js";

/** The operation of every receipt of a change of the settings. */
const receiptOperation = "operate";

/** A change of the settings that was accepted to be decided about. Nothing of it may be logged. */
export interface OperationCommand extends ParsedOperation {
  /**
   * For the receipt, which also needs the workspace's restore epoch as it is under the lock. The intent has the values
   * of the secrets, so that a retry with another value is another command. Only a keyed digest of it is ever stored.
   */
  readonly receipt: Omit<Command, "restoreEpoch">;
  /** One for each change, for what it creates. */
  readonly newIds: readonly string[];
}

const preconditionsOf = ({ installationId, restoreEpoch, ownerGeneration, liveId }: OperationRequest) =>
  encodeFields(["quasit operation preconditions 1", installationId, restoreEpoch, ownerGeneration, liveId]);

function refuseForeign({ requestId, restoreEpoch, installationId }: OperationRequest, authorized: string) {
  if (installationId !== authorized) {
    throw new OperationRefusal("installation", "/installationId");
  }
  if (parseRequestId(requestId)?.restoreEpoch !== restoreEpoch) {
    throw new OperationRefusal("malformed", "/requestId");
  }
}

/**
 * Reads one request to change the settings. Its ID begins with a window of `issueSaveWindow`. The bytes that a retry is
 * compared by are those that came. Rejects with a `BodyRefusal` or an `OperationRefusal`.
 */
export async function acceptOperation(
  reader: BodyReader,
  input: BodyInput,
  { principal, installationId }: SaveAuthority,
): Promise<OperationCommand> {
  requirePrincipal(principal);
  const { value, bytes } = await reader.readExact(input);
  const { request, secrets } = parseOperation(value);
  refuseForeign(request, installationId);
  return Object.freeze({
    receipt: Object.freeze({
      requestId: request.requestId,
      principal,
      operation: receiptOperation,
      preconditions: preconditionsOf(request),
      intent: bytes,
    }),
    request: freeze(request),
    secrets,
    newIds: freeze(request.changes.map(() => randomUUID() as string)),
  });
}
