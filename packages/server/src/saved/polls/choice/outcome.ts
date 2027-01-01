import { Ajv2020 } from "ajv/dist/2020.js";

import { codes, QuasitError } from "@quasit/core";

import { closed, text } from "../../../durable/frames/parts.js";
import type { CursorChange } from "../../../store/polls/choose.js";
import type { WorkspaceHeads } from "../../../store/saved/draft/heads.js";
import { evidenceFields, type StreamEvidence } from "../../../triggers/progress/stream.js";
import { type CommandOutcome, outcomeOf } from "../../review/reviewing.js";

/** What a cursor belongs to, without the cursor. */
interface Binding {
  readonly stream: Readonly<Record<keyof StreamEvidence, string>>;
  /** As decimal text. */
  readonly revision: string;
}

/** What a choice did. It is kept in the receipt, which is to show neither who sent a command nor what a cursor holds. */
export interface CursorResult {
  /** Change it whenever the form of a result changes, and go on to read the forms before it. */
  readonly form: 1;
  readonly choice: "keep" | "clear";
  readonly before: Binding;
  readonly after: Binding;
  /** In epoch milliseconds of the database's clock. */
  readonly chosenAt: number;
}

export type CursorOutcome =
  | CommandOutcome<CursorResult, "unproven" | "clear_required" | "unattested">
  /** Something of what the sender was shown is another by now, or there is no such source. */
  | { readonly state: "conflict"; readonly requestId: string; readonly heads: WorkspaceHeads };

type Chosen = Extract<CursorChange, { readonly kind: "chosen" }>;

/** No stream is bound of which something is missing. */
const bindingOf = ({ stream, revision }: Chosen["before"]): Binding => ({
  stream: stream as Binding["stream"],
  revision: String(revision),
});

export const resultOf = (choice: CursorResult["choice"], { before, after, at }: Chosen): CursorResult => ({
  ...{ form: 1, choice, before: bindingOf(before), after: bindingOf(after), chosenAt: at },
});

export const encodeResult = (result: CursorResult): Uint8Array => Buffer.from(JSON.stringify(result));

const stream = closed(Object.fromEntries(evidenceFields.map(field => [field, text])));
const binding = closed({ stream, revision: text });
const isResult = new Ajv2020().compile<CursorResult>(
  closed({
    ...{ form: { const: 1 }, choice: { enum: ["keep", "clear"] } },
    ...{ before: binding, after: binding, chosenAt: { type: "number" } },
  }),
);

/** Throws for what is no result of a choice. */
function decodeResult(bytes: Uint8Array): CursorResult {
  const stored: unknown = JSON.parse(Buffer.from(bytes).toString());
  if (!isResult(stored)) {
    throw new QuasitError(codes.internal, "The result of a choice of a cursor has another form");
  }
  return stored;
}

export const settledOutcome = outcomeOf(decodeResult);
