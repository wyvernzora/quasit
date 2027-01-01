import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, QuasitError } from "@quasit/core";

import { object } from "../check/answer.js";

/** What made the reviewed code live. It is kept in the receipt, so every retry gets the same, whatever is live by now. */
export interface PublicationResult {
  readonly operation: "publication" | "rollback";
  readonly reviewId: string;
  readonly activationId: string;
  /** The number of the activation, in the order in which they became live. */
  readonly activation: string;
  /** The activation that was live before. */
  readonly predecessorId: string;
  readonly snapshotId: string;
  readonly settingsId: string;
  readonly validationId: string;
  /** How often other code became live, this time included, as decimal text. */
  readonly codeSeq: string;
  /** In epoch milliseconds of the database's clock. */
  readonly activatedAt: number;
}

/** Change it whenever the form of what is written changes, and go on to read the forms before it. */
const formVersion = 1;

const text = { type: "string" };

const hasForm = new Ajv2020().compile<{ readonly result: PublicationResult }>(
  object({
    form: { const: formVersion },
    result: object({
      ...{ operation: { enum: ["publication", "rollback"] }, reviewId: text, activationId: text, activation: text },
      ...{ predecessorId: text, snapshotId: text, settingsId: text, validationId: text, codeSeq: text },
      activatedAt: { type: "number" },
    }),
  }),
);

export const encodePublication = (result: PublicationResult): Uint8Array =>
  Buffer.from(JSON.stringify({ form: formVersion, result }));

export function decodePublication(bytes: Uint8Array): PublicationResult {
  const stored: unknown = JSON.parse(Buffer.from(bytes).toString());
  if (!hasForm(stored)) {
    throw new QuasitError(codes.internal, "The receipt of a publication has another form");
  }
  return stored.result;
}
