import { compileWire, wireSchema } from "../../request/wire.js";
import { requirePrincipal } from "../../store/saved/receipts/request-id.js";
import { maxShortText } from "../commands/bounds.js";
import type { BodyInput, BodyReader } from "../input/reader.js";
import { type Accepted, readRequest } from "../review/command.js";
import { ReviewRefusal } from "../review/refusal.js";
import { encodeFields } from "../save/fields.js";

/** What someone wants to make live. All else is what the review says, so nothing that came later can be taken for it. */
export type PublicationRequest = {
  readonly requestId: string;
  readonly reviewId: string;
  /** Kept with the activation. It may be empty. */
  readonly message: string;
} & (
  | { readonly operation: "publication" }
  /** The activation to go back to, as its actor knows it. The review has to be of the same. */
  | { readonly operation: "rollback"; readonly targetId: string }
);

export type PublicationCommand = Accepted<PublicationRequest>;

const isPublicationRequest = compileWire<PublicationRequest>(wireSchema("PublicationRequest"));

/** Rejects with a `BodyRefusal` or a `ReviewRefusal`. */
export async function acceptPublication(
  reader: BodyReader,
  input: BodyInput,
  principal: string,
): Promise<PublicationCommand> {
  requirePrincipal(principal);
  const { request, bytes } = await readRequest(reader, input, isPublicationRequest);
  if (Buffer.byteLength(request.message) > maxShortText) {
    throw new ReviewRefusal("message_too_long", "/message");
  }
  const { operation, requestId, reviewId } = request;
  const targetId = operation === "rollback" ? request.targetId : "";
  return Object.freeze({
    request,
    receipt: Object.freeze({
      ...{ requestId, principal, operation, intent: bytes },
      preconditions: encodeFields(["quasit publication preconditions 1", reviewId, targetId]),
    }),
  });
}
