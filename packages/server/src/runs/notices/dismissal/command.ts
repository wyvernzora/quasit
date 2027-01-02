import type { dismissNotice } from "@quasit/api/internal";

import { compileWire, wireSchema } from "../../../request/wire.js";
import type { BodyInput, BodyReader } from "../../../saved/input/reader.js";
import { type Accepted, readRequest } from "../../../saved/review/command.js";
import { ReviewRefusal } from "../../../saved/review/refusal.js";
import { encodeFields } from "../../../saved/save/fields.js";
import { type FailureKey, storedKind } from "../../../store/notices/events.js";
import { requirePrincipal } from "../../../store/saved/receipts/request-id.js";

/** That nobody is to be told of a failure. */
export interface DismissalRequest {
  readonly requestId: string;
  readonly failure: FailureKey;
  /** Kept with the decision. */
  readonly reason: string;
}

export type DismissalCommand = Accepted<DismissalRequest>;

const maxReasonBytes = 4096;

const isDismissalRequest = compileWire<Parameters<typeof dismissNotice>[0]>(wireSchema("DismissalRequest"));

/** Rejects with a `BodyRefusal` or a `ReviewRefusal`. */
export async function acceptDismissal(
  reader: BodyReader,
  input: BodyInput,
  principal: string,
): Promise<DismissalCommand> {
  requirePrincipal(principal);
  const { request, bytes } = await readRequest(reader, input, isDismissalRequest);
  if (Buffer.byteLength(request.reason) > maxReasonBytes) {
    throw new ReviewRefusal("message_too_long", "/reason");
  }
  const failure = Object.freeze({ ...request.failure, kind: storedKind(request.failure.kind) });
  return Object.freeze({
    request: Object.freeze({ ...request, failure }),
    receipt: Object.freeze({
      ...{ requestId: request.requestId, principal, operation: "dismiss", intent: bytes },
      preconditions: encodeFields(["quasit dismissal preconditions 1", failure.kind, failure.subject, failure.episode]),
    }),
  });
}
