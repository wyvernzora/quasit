import { codes, type Json, QuasitError } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";
import type { Digest, ObjectId } from "../identity/ids.js";

import { isDiagnostic, type PreparationOutcome, type PreparationRequest, type TaskDiagnostic } from "./outcome.js";
import { decodeProduct } from "./product.js";

/** What an outcome is kept under, and what the version has to be for it. */
export type OutcomeKey = Pick<PreparationRequest, "versionId" | "abi" | "driver" | "authoredDigest">;

/** An outcome as it is stored: a product and its digest, or a diagnostic. */
export type OutcomeContent =
  | { readonly product: Uint8Array; readonly productDigest: Digest; readonly diagnostic: null }
  | { readonly product: null; readonly productDigest: null; readonly diagnostic: Uint8Array };

/** Which outcome it is, without the bytes of a product. */
export type OutcomeFacts = { readonly [Field in "productDigest" | "diagnostic"]: OutcomeContent[Field] };

/** As many as the table takes, far more than a diagnostic has. */
const maxDiagnosticBytes = 64 * 1024;

/** In a fixed order and with no other field, so that the same diagnostic always is the same bytes. */
function encodeDiagnostic({ subject, code, message, pointer, line, column }: TaskDiagnostic): Uint8Array {
  const { kind, taskId, field } = subject;
  const place = {
    ...(pointer !== undefined && { pointer }),
    ...(line !== undefined && { line }),
    ...(column !== undefined && { column }),
  };
  const diagnostic: Json = { subject: { kind, taskId, field }, code, message, ...place };
  return Buffer.from(encodeJson(diagnostic, maxDiagnosticBytes));
}

/** The stored diagnostic of a task. Throws for anything else, and nothing of the bytes is told, so there is no cause. */
export function readDiagnostic(bytes: Uint8Array | null, taskId: ObjectId): TaskDiagnostic {
  let diagnostic: unknown;
  try {
    diagnostic = bytes && JSON.parse(Buffer.from(bytes).toString());
  } catch {
    diagnostic = undefined;
  }
  if (!isDiagnostic(diagnostic, taskId)) {
    throw new QuasitError(codes.internal, "A saved diagnostic cannot be read");
  }
  return diagnostic;
}

/**
 * What to store of an outcome, in bytes of its own, since whoever made the outcome can still write to those it gave.
 * Throws unless these can be read back: a product as one of this driver and ABI with the digest that it came with, and a
 * diagnostic as one of this task. It hashes and parses all of the product, so it has no place in a decision.
 */
export function contentOf(
  outcome: Extract<PreparationOutcome, { readonly state: "prepared" | "refused" }>,
  { taskId, driver, abi }: Pick<PreparationRequest, "taskId" | "driver" | "abi">,
): OutcomeContent {
  if (outcome.state === "refused") {
    const diagnostic = encodeDiagnostic(outcome.diagnostic);
    readDiagnostic(diagnostic, taskId);
    return { product: null, productDigest: null, diagnostic };
  }
  const { digest } = outcome;
  const product = Uint8Array.from(outcome.bytes);
  decodeProduct(product, { driver, abi, digest });
  return { product, productDigest: digest, diagnostic: null };
}
