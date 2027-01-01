import { randomUUID } from "node:crypto";

import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";

import { requirePrincipal } from "../../store/saved/receipts/request-id.js";
import type { Command } from "../../store/saved/receipts/store.js";
import { id, sequence } from "../activate/command/schema.js";
import { list, object } from "../check/answer.js";
import { freeze } from "../input/freeze.js";
import type { BodyInput, BodyReader } from "../input/reader.js";
import { encodeFields } from "../save/fields.js";

import { ReviewRefusal } from "./refusal.js";

const maxBigint = 2n ** 63n - 1n;

/** As many as a selection that is checked may have members. */
const maxCases = 10_000;

/** What someone wants to review. What is live, and the draft, are never theirs to say: they are taken as they are. */
export type ReviewRequest = {
  readonly requestId: string;
  /** The cases that have to pass before the candidate can become live. */
  readonly caseIds: readonly string[];
} & (
  | {
      readonly operation: "publication";
      /** Only this draft will do, as decimal text. Without it, whatever the draft is when the review is opened. */
      readonly draftSeq?: string;
    }
  | {
      readonly operation: "rollback";
      /** The activation to go back to. */
      readonly targetId: string;
    }
);

/** A command that was accepted to be decided about. Its receipt also needs the restore epoch as it is under the lock. */
export interface Accepted<Request> {
  readonly request: Request;
  readonly receipt: Omit<Command, "restoreEpoch">;
}

export interface ReviewCommand extends Accepted<ReviewRequest> {
  /** For the review that it opens. */
  readonly newId: string;
}

const caseIds = { ...list(id), maxItems: maxCases, uniqueItems: true };

const isReviewRequest = new Ajv2020({ discriminator: true }).compile<ReviewRequest>({
  type: "object",
  discriminator: { propertyName: "operation" },
  required: ["operation"],
  oneOf: [
    object(
      { requestId: { type: "string" }, operation: { const: "publication" }, draftSeq: sequence, caseIds },
      "draftSeq",
    ),
    object({ requestId: { type: "string" }, operation: { const: "rollback" }, targetId: id, caseIds }),
  ],
});

/** The request in a body, with the bytes that a retry is compared by. Rejects with a `BodyRefusal` or `ReviewRefusal`. */
export async function readRequest<Request>(reader: BodyReader, input: BodyInput, isRequest: ValidateFunction<Request>) {
  const { value, bytes } = await reader.readExact(input);
  const sent: unknown = value;
  if (!isRequest(sent)) {
    throw new ReviewRefusal("malformed", isRequest.errors?.[0]?.instancePath);
  }
  return { request: freeze(sent), bytes };
}

export async function acceptReview(reader: BodyReader, input: BodyInput, principal: string): Promise<ReviewCommand> {
  requirePrincipal(principal);
  const { request, bytes } = await readRequest(reader, input, isReviewRequest);
  const { draftSeq = "" } = request.operation === "publication" ? request : {};
  if (draftSeq !== "" && BigInt(draftSeq) > maxBigint) {
    throw new ReviewRefusal("malformed", "/draftSeq");
  }
  return Object.freeze({
    request,
    receipt: Object.freeze({
      ...{ requestId: request.requestId, principal, operation: "review", intent: bytes },
      preconditions: encodeFields(["quasit review preconditions 1", draftSeq]),
    }),
    newId: randomUUID(),
  });
}
