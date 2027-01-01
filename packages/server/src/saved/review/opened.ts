import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, QuasitError } from "@quasit/core";

import type { WorkspaceHeads } from "../../store/saved/draft/heads.js";
import type { SettledCommand } from "../../store/saved/receipts/store.js";
import { object } from "../check/answer.js";

import type { ReviewSelection } from "./stored.js";

/** What the opening of a review settled. It is kept in the receipt, so every retry gets the same review. */
export interface OpenedReview {
  readonly reviewId: string;
  readonly operation: "publication" | "rollback";
  /** The candidate, whatever the draft is by now. */
  readonly snapshotId: string;
  /** The sequence of the draft that it is, as decimal text, or null for a rollback. */
  readonly draftSeq: string | null;
  readonly targetId: string | null;
  readonly liveId: string;
  readonly settingsId: string;
  /** In epoch milliseconds of the database's clock. The review can end before, with the evidence of its check. */
  readonly expiresAt: number;
}

export const openedOf = (selection: ReviewSelection, expiresAt: number): OpenedReview => {
  const { id, operation, snapshotId, draftSeq, targetId, liveId, settingsId } = selection;
  return {
    ...{ reviewId: id, operation, snapshotId, draftSeq: draftSeq === null ? null : String(draftSeq) },
    ...{ targetId, liveId, settingsId, expiresAt },
  };
};

export type OpeningOutcome =
  | {
      readonly state: "completed";
      readonly requestId: string;
      readonly result: OpenedReview;
      /** Whether it has neither expired nor been used. The workspace may have moved on from it all the same. */
      readonly isOpen: boolean;
      /** The activation that came of it, or null if none did. */
      readonly activationId: string | null;
      readonly heads: WorkspaceHeads;
    }
  /** The draft is not the one that the sender insists on. */
  | { readonly state: "conflict"; readonly requestId: string; readonly heads: WorkspaceHeads }
  | { readonly state: "pending"; readonly requestId: string; readonly heads: WorkspaceHeads }
  | {
      readonly state: "refused";
      readonly requestId: string;
      readonly reason:
        | "unauthorized"
        | Exclude<SettledCommand["status"], "pending" | "finished">
        /** There never was the activation to go back to. */
        | "unknown_target"
        /** The candidate does not have one of the cases. */
        | "unknown_case"
        /** The candidate has the very versions that are live. */
        | "nothing_changed";
    };

/** Change it whenever the form of what is written changes, and go on to read the forms before it. */
const formVersion = 1;

const text = { type: "string" };
const nullable = { type: ["string", "null"] };

const hasForm = new Ajv2020().compile<{ readonly opened: OpenedReview }>(
  object({
    form: { const: formVersion },
    opened: object({
      ...{ reviewId: text, operation: { enum: ["publication", "rollback"] }, snapshotId: text, draftSeq: nullable },
      ...{ targetId: nullable, liveId: text, settingsId: text, expiresAt: { type: "integer" } },
    }),
  }),
);

export const encodeOpened = (opened: OpenedReview): Uint8Array =>
  Buffer.from(JSON.stringify({ form: formVersion, opened }));

export function decodeOpened(bytes: Uint8Array): OpenedReview {
  const stored: unknown = JSON.parse(Buffer.from(bytes).toString());
  if (!hasForm(stored)) {
    throw new QuasitError(codes.internal, "The receipt of a review has another form");
  }
  return stored.opened;
}
