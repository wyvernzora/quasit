import type { Json } from "@quasit/core";

import { compileWire, wireSchema } from "../../../request/wire.js";
import { parseRequestId, requirePrincipal } from "../../../store/saved/receipts/request-id.js";
import type { Command } from "../../../store/saved/receipts/store.js";
import { namesNothingTwice } from "../../admit/asked-form.js";
import type { SaveAuthority } from "../../commands/accept.js";
import { isExact } from "../../commands/parse.js";
import { freeze } from "../../input/freeze.js";
import type { BodyInput, BodyReader } from "../../input/reader.js";
import { encodeFields } from "../../save/fields.js";
import type { RequestedStart } from "../start.js";

import { StartRefusal } from "./refusal.js";

/** A request to start one run, by the installation that its sender saw and by nothing else of what is live. */
export interface StartRequest {
  readonly installationId: string;
  /** Decimal text. */
  readonly restoreEpoch: string;
  readonly requestId: string;
  readonly start: RequestedStart;
}

/** A request to start a run that was accepted to be decided about. Nothing of it may be logged. */
export interface StartCommand {
  /** For the receipt, which also needs the workspace's restore epoch as it is under the lock. */
  readonly receipt: Omit<Command, "restoreEpoch">;
  readonly request: StartRequest;
}

const isStartRequest = compileWire<StartRequest>({
  allOf: [wireSchema("StartRequest"), { type: "object", properties: { start: namesNothingTwice } }],
});

function parsed(body: Json): StartRequest {
  const value: unknown = body;
  if (!isStartRequest(value)) {
    throw new StartRefusal("malformed", isStartRequest.errors?.[0]?.instancePath);
  }
  if (!isExact(body)) {
    throw new StartRefusal("inexact_number", "/start");
  }
  return value;
}

/**
 * Reads one request to start a run. Its ID begins with a window of `issueSaveWindow`. The bytes that a retry is
 * compared by are those that came. Rejects with a `BodyRefusal` or a `StartRefusal`.
 */
export async function acceptStart(
  reader: BodyReader,
  input: BodyInput,
  { principal, installationId: authorized }: SaveAuthority,
): Promise<StartCommand> {
  requirePrincipal(principal);
  const { value, bytes } = await reader.readExact(input);
  const request = parsed(value);
  const { installationId, restoreEpoch, requestId } = request;
  if (installationId !== authorized) {
    throw new StartRefusal("installation", "/installationId");
  }
  if (parseRequestId(requestId)?.restoreEpoch !== restoreEpoch) {
    throw new StartRefusal("malformed", "/requestId");
  }
  const preconditions = encodeFields(["quasit start preconditions 1", installationId, restoreEpoch]);
  return Object.freeze({
    receipt: Object.freeze({ requestId, principal, operation: "start", preconditions, intent: bytes }),
    request: freeze(request),
  });
}
