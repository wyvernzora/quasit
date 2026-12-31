import { randomUUID } from "node:crypto";

import { codes, type Json, QuasitError } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";
import { issueCommandWindow, parseRequestId, requirePrincipal } from "../../store/saved/receipts/request-id.js";
import type { Command } from "../../store/saved/receipts/store.js";
import type { ObjectId } from "../identity/ids.js";
import type { BodyInput, BodyReader } from "../input/reader.js";
import { encodeFields } from "../save/fields.js";

import { parseSaveRequest } from "./parse.js";
import { SaveRefusal } from "./refusal.js";
import type { Original, SaveRequest } from "./request.js";

/** The operation of every receipt of a save. */
const saveOperation = "save";

/** How long after a read its commands can be sent, by the database's clock. */
const windowMs = 3_600_000;

const maxJsonBytes = 16 * 1024 * 1024;

/** Who sends a request, and where the caller has allowed them to save. Neither is taken from the request. */
export interface SaveAuthority {
  readonly principal: string;
  readonly installationId: string;
}

/** A request to save that was accepted. It is frozen, except that JavaScript cannot freeze the bytes in `receipt`. */
export interface SaveCommand {
  /** For the receipt, which also needs the workspace's restore epoch as it is under the lock. */
  readonly receipt: Omit<Command, "restoreEpoch">;
  readonly request: SaveRequest;
  /** One for each edit, for what it creates. */
  readonly newIds: readonly ObjectId[];
  /** What the IDs of all new versions are derived from, so that preparing the command again gives the same. */
  readonly idSeed: string;
}

/**
 * The installation's own copy of its key for receipts. Restarts and restores need the same key, so none is made up here
 * for one that is missing.
 */
export function requireReceiptKey(configured: Uint8Array | undefined): Uint8Array {
  if (!configured || configured.byteLength < 32) {
    throw new QuasitError(codes.invalid, "The installation needs a key of command receipts of at least 32 bytes");
  }
  return new Uint8Array(configured);
}

export interface SaveWindow {
  readonly restoreEpoch: string;
  readonly principal: string;
  /** What the database's clock says, in epoch milliseconds. */
  readonly now: number;
}

/** What a client puts before the nonce of each command that it sends after one read. */
export const issueSaveWindow = (key: Uint8Array, { now, ...window }: SaveWindow) =>
  issueCommandWindow(key, { ...window, expiresAt: Math.floor(now) + windowMs });

const originalText = (original: Original): Json =>
  "caseId" in original ? ["case", original.caseId, original.versionId] : ["task", original.taskId, original.versionId];

/** All that the request says of what its author saw, before anything is compared with the draft. */
function preconditionsOf({ versions, reads, absentNames, edits, ...request }: SaveRequest) {
  const removals = edits.flatMap((edit, index) => ("confirm" in edit ? [[index, edit]] : []));
  const lists = [versions.map(originalText), reads.map(originalText), absentNames, removals];
  return encodeFields([
    "quasit save preconditions 1",
    request.installationId,
    request.restoreEpoch,
    request.draftSeq,
    request.codeSeq,
    ...lists.map(value => encodeJson(value as unknown as Json, maxJsonBytes)),
  ]);
}

function freeze<Value>(value: Value): Value {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

function refuseForeign({ requestId, restoreEpoch, installationId }: SaveRequest, authorized: string) {
  if (installationId !== authorized) {
    throw new SaveRefusal("installation", "/installationId");
  }
  if (parseRequestId(requestId)?.restoreEpoch !== restoreEpoch) {
    throw new SaveRefusal("malformed", "/requestId");
  }
}

/**
 * Reads one request to save. The bytes that a retry is compared by are those the edits were parsed from. Whether the
 * request ID is authentic and still open is for the receipts to say. Rejects with a `BodyRefusal` or a `SaveRefusal`.
 */
export async function acceptSave(
  reader: BodyReader,
  input: BodyInput,
  { principal, installationId }: SaveAuthority,
): Promise<SaveCommand> {
  requirePrincipal(principal);
  const { value, bytes } = await reader.readExact(input);
  const request = parseSaveRequest(value);
  refuseForeign(request, installationId);
  return Object.freeze({
    receipt: Object.freeze({
      requestId: request.requestId,
      principal,
      operation: saveOperation,
      preconditions: preconditionsOf(request),
      intent: bytes,
    }),
    request: freeze(request),
    newIds: freeze(request.edits.map(() => randomUUID() as string as ObjectId)),
    idSeed: randomUUID(),
  });
}
