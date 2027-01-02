import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, QuasitError } from "@quasit/core";

import { closed } from "../../durable/frames/parts.js";
import { id } from "../../durable/frames/saved-run/selectors.js";
import type { Refusal } from "../admit/refusal.js";
import type { SaveRejection } from "../save/outcome.js";

import type { Hindrance } from "./admit.js";

/** What one request to start a run did. It is kept in the receipt, so every retry gets the same run. */
export interface StartResult {
  /** Change it whenever the form of a result changes, and go on to read the forms before it. */
  readonly form: 1;
  readonly runId: string;
}

export const encodeStartResult = (result: StartResult): Uint8Array => Buffer.from(JSON.stringify(result));

const isResult = new Ajv2020().compile<StartResult>(closed({ form: { const: 1 }, runId: id }));

/** Throws for what is no result of a start. */
export function decodeStartResult(bytes: Uint8Array): StartResult {
  const stored: unknown = JSON.parse(Buffer.from(bytes).toString());
  if (!isResult(stored)) {
    throw new QuasitError(codes.internal, "The result of a start has another form");
  }
  return stored;
}

/** What a caller learns of a request to start a run. Only `completed` is stored. */
export type StartOutcome =
  | { readonly state: "completed"; readonly requestId: string; readonly result: StartResult }
  | { readonly state: "pending"; readonly requestId: string }
  /** The request may not be carried out, whatever it asks for. */
  | { readonly state: "refused"; readonly requestId: string; readonly reason: SaveRejection }
  /** The run may not be started as things are. The same request is judged anew. */
  | { readonly state: "rejected"; readonly requestId: string; readonly refusals: readonly Refusal[] }
  /**
   * The run cannot be started now: what it depends on kept changing or is being replaced, something occupies its
   * automation, or too many runs are unfinished. The same request can be sent again.
   */
  | { readonly state: "unavailable"; readonly requestId: string; readonly reason: Hindrance };
