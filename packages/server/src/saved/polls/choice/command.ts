import type { CursorChoiceRequest } from "@quasit/api/internal";

import { compileWire, wireSchema } from "../../../request/wire.js";
import { requirePrincipal } from "../../../store/saved/receipts/request-id.js";
import type { BodyInput, BodyReader } from "../../input/reader.js";
import { type Accepted, readRequest } from "../../review/command.js";
import { encodeFields } from "../../save/fields.js";

/** What somebody chose about the cursor of a source that changed. */
export interface CursorCommand extends Accepted<CursorChoiceRequest> {
  readonly workflowId: string;
}

const isCursorRequest = compileWire<CursorChoiceRequest>(wireSchema("CursorChoiceRequest"));

/** Rejects with a `BodyRefusal` or a `ReviewRefusal`. */
export async function acceptCursorChoice(
  reader: BodyReader,
  input: BodyInput,
  { principal, workflowId }: { readonly principal: string; readonly workflowId: string },
): Promise<CursorCommand> {
  requirePrincipal(principal);
  const { request, bytes } = await readRequest(reader, input, isCursorRequest);
  return Object.freeze({
    ...{ request, workflowId },
    receipt: Object.freeze({
      ...{ requestId: request.requestId, principal, operation: "cursor", intent: bytes },
      // The body does not say which workflow it was sent to.
      preconditions: encodeFields(["quasit cursor preconditions 1", workflowId]),
    }),
  });
}
