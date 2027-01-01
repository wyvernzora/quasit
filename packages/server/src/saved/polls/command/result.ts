import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, QuasitError } from "@quasit/core";

import { closed } from "../../../durable/frames/parts.js";
import { id } from "../../../durable/frames/saved-run/selectors.js";
import { type PollStatus, readPoll } from "../../../store/polls/attempt.js";
import type { Queryable } from "../../../store/queryable.js";
import type { SettledCommand } from "../../../store/saved/receipts/store.js";

/** What a request to poll did. It is kept in the receipt, so every retry is told of the same poll. */
interface PollResult {
  /** Change it whenever the form of a result changes, and go on to read the forms before it. */
  readonly form: 1;
  readonly decisionId: string;
}

const isResult = new Ajv2020().compile<PollResult>(closed({ form: { const: 1 }, decisionId: id }));

export const encodePollResult = (decisionId: string): Uint8Array =>
  Buffer.from(JSON.stringify({ form: 1, decisionId } satisfies PollResult));

/**
 * How the poll stands that a command has begun. Its receipt always has a result, and its poll is never deleted. Rejects
 * for what is damaged.
 */
export async function recordedPoll(
  db: Queryable,
  recorded: Extract<SettledCommand, { readonly status: "pending" | "finished" }>,
): Promise<PollStatus> {
  const stored: unknown = recorded.status === "finished" && JSON.parse(Buffer.from(recorded.result).toString());
  const poll = isResult(stored) ? await readPoll(db, stored.decisionId) : undefined;
  if (!poll) {
    throw new QuasitError(codes.internal, "The receipt of a request to poll names no poll");
  }
  return poll;
}
