import type { PollRequest } from "@quasit/api/internal";

import { compileWire, wireSchema } from "../../../request/wire.js";
import type { PollOrigin } from "../../../store/polls/reserve.js";
import { parseRequestId, requirePrincipal } from "../../../store/saved/receipts/request-id.js";
import type { BodyInput, BodyReader } from "../../input/reader.js";
import { type Accepted, readRequest } from "../../review/command.js";
import { ReviewRefusal } from "../../review/refusal.js";
import { encodeFields } from "../../save/fields.js";

type SentPoll = Readonly<PollRequest>;

/** A request to poll an automation that was accepted to be decided about. */
export interface PollCommand extends Accepted<SentPoll> {
  readonly automationId: string;
  readonly origin: Extract<PollOrigin, { readonly kind: "request" }>;
}

const isPollRequest = compileWire<SentPoll>(wireSchema("PollRequest"));

/**
 * Rejects with a `BodyRefusal` or a `ReviewRefusal`. The automation is not in the body, so the receipt is bound to it.
 */
export async function acceptPoll(
  reader: BodyReader,
  input: BodyInput,
  { principal, automationId }: { readonly principal: string; readonly automationId: string },
): Promise<PollCommand> {
  requirePrincipal(principal);
  const { request, bytes } = await readRequest(reader, input, isPollRequest);
  const { requestId } = request;
  const restoreEpoch = parseRequestId(requestId)?.restoreEpoch;
  if (restoreEpoch === undefined) {
    throw new ReviewRefusal("malformed", "/requestId");
  }
  return Object.freeze({
    ...{ automationId, request },
    origin: { kind: "request", restoreEpoch, requestId } as const,
    receipt: Object.freeze({
      ...{ requestId, principal, operation: "poll", intent: bytes },
      preconditions: encodeFields(["quasit poll preconditions 1", automationId]),
    }),
  });
}
