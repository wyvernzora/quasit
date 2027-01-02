import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, type Json, QuasitError } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";
import type { WorkspaceHeads } from "../../store/saved/draft/heads.js";
import { list, object } from "../check/answer.js";
import type { CheckFailure } from "../check/result.js";
import type { SaveRejection } from "../save/outcome.js";

import { type ChangeEvidence, type OperationRule, ruleVersions } from "./decide/evidence.js";
import type { Rejection } from "./decide/rejection.js";

/** Far more than all automations that settings have room for can come to. */
const maxResultBytes = 16 * 1024 * 1024;

/**
 * What one change of the settings did. It is kept in the receipt, so every retry gets the same, whatever was changed
 * since. It has no value of a secret and no account.
 */
export interface OperationResult {
  /** Change it whenever the form of a result changes, and go on to read the forms before it. */
  readonly form: 1;
  readonly activationId: string;
  /** The number of the activation, in the order in which they became live. */
  readonly activation: string;
  readonly settingsId: string;
  readonly validationId: string;
  readonly rule: OperationRule;
  /** In epoch milliseconds of the database's clock. Every timer that was changed starts anew from then. */
  readonly activatedAt: number;
  /** The ID that each change of the request made, or null for one that made nothing new. */
  readonly created: readonly (string | null)[];
  /** As the evidence has it. Each of them is in the settings too, which bounds how long it is. */
  readonly blocked: ChangeEvidence["blocked"];
}

export const encodeOperationResult = (result: OperationResult): Uint8Array =>
  Buffer.from(encodeJson(result as unknown as Json, maxResultBytes));

const text = { type: "string" };
const idsOrNull = list({ type: ["string", "null"] });
const isResult = new Ajv2020().compile<OperationResult>(
  object({
    form: { const: 1 },
    ...{ activationId: text, activation: text, settingsId: text, validationId: text },
    ...{ rule: { enum: Object.keys(ruleVersions) }, activatedAt: { type: "number" } },
    ...{ created: idsOrNull, blocked: idsOrNull },
  }),
);

/** Throws for what is no result of a change. */
export function decodeOperationResult(bytes: Uint8Array): OperationResult {
  const stored: unknown = JSON.parse(Buffer.from(bytes).toString());
  if (!isResult(stored)) {
    throw new QuasitError(codes.internal, "The result of a change of the settings has another form");
  }
  return stored;
}

/** What a caller learns of a change. The heads are as they are now, and the result as it was. */
export type OperationOutcome =
  | {
      readonly state: "completed";
      readonly requestId: string;
      readonly actor: string;
      readonly result: OperationResult;
      readonly heads: WorkspaceHeads;
    }
  /** Something else is live than its sender saw, or another server has the installation. */
  | {
      readonly state: "conflict";
      readonly requestId: string;
      readonly precondition: "live" | "ownerGeneration";
      /** As the sender saw it. */
      readonly expected: string;
      readonly heads: WorkspaceHeads;
    }
  /** The change may not be made as it is. Nothing is stored, and the same request is judged anew. */
  | { readonly state: "rejected"; readonly requestId: string; readonly rejections: readonly Rejection[] }
  | { readonly state: "pending"; readonly requestId: string; readonly heads: WorkspaceHeads }
  | { readonly state: "refused"; readonly requestId: string; readonly reason: SaveRejection }
  /**
   * It could not be checked, for the reason of the checker, or what it was checked against changed meanwhile. Nothing
   * is stored, and the same request can be sent again.
   */
  | { readonly state: "unavailable"; readonly requestId: string; readonly reason: CheckFailure };
