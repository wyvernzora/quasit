import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, QuasitError } from "@quasit/core";

import { closed } from "../../../durable/frames/parts.js";
import { id } from "../../../durable/frames/saved-run/selectors.js";
import { type CommandOutcome, outcomeOf } from "../../../saved/review/reviewing.js";
import type { NoticeDecision } from "../../../store/notices/decided.js";
import { type Suppression, suppressions } from "../../../store/notices/schema.js";

/**
 * What is decided of the failure, by this request or before it. It is kept in the receipt, which is to show neither who
 * sent a command nor what was in it, so it says nothing of who dismissed the failure and why.
 */
export interface DismissalResult {
  /** Change it whenever the form of a result changes, and go on to read the forms before it. */
  readonly form: 1;
  readonly disposition: NoticeDecision["disposition"];
  /** In epoch milliseconds of the database's clock. */
  readonly decidedAt: number;
  /** The run that tells of an `admitted` failure. */
  readonly runId?: string;
  /** Why a `suppressed` one is not told of. */
  readonly suppression?: Suppression;
}

/** A failure is `unknown` if there never was one, or if it is of a run that the sender may not see. */
export type DismissalOutcome = CommandOutcome<DismissalResult, "unknown">;

export function resultOf(decision: NoticeDecision): DismissalResult {
  const { disposition, decidedAt } = decision;
  return {
    ...{ form: 1, disposition, decidedAt },
    ...(disposition === "admitted" && { runId: decision.runId }),
    ...(disposition === "suppressed" && { suppression: decision.suppression }),
  };
}

export const encodeResult = (result: DismissalResult): Uint8Array => Buffer.from(JSON.stringify(result));

const isResult = new Ajv2020().compile<DismissalResult>(
  closed(
    {
      form: { const: 1 },
      disposition: { enum: ["admitted", "suppressed", "dismissed"] },
      decidedAt: { type: "number" },
    },
    { runId: id, suppression: { enum: suppressions } },
  ),
);

/** Throws for what is no result of a dismissal. */
function decodeResult(bytes: Uint8Array): DismissalResult {
  const stored: unknown = JSON.parse(Buffer.from(bytes).toString());
  if (!isResult(stored)) {
    throw new QuasitError(codes.internal, "The result of a dismissal has another form");
  }
  return stored;
}

export const settledOutcome = outcomeOf(decodeResult);
