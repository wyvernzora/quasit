import { counted } from "../../draft/words.js";

import type { ModelOffer } from "./allowances.js";
import type { CallPath } from "./call-paths.js";

/** What the run button and its note are worded from. */
interface NoteFacts {
  readonly isStarting: boolean;
  /** How many errors the Problems strip shows. */
  readonly errors: number;
  /** Whether the input or an answer is not valid. */
  readonly isBad: boolean;
  /** The models that the prompt tasks ask. */
  readonly offers: readonly ModelOffer[];
  readonly writes: readonly CallPath[];
  readonly reads: number;
}

export interface NoteWords {
  readonly label: string;
  /** Whether the button is in the risk style, as the run writes for real. */
  readonly risk: boolean;
  readonly note: string;
  /** Whether the note warns of these writes. */
  readonly warn: boolean;
  /** Whether something has to be put right, or to end, before the button does anything. */
  readonly disabled: boolean;
}

/** Why the button does nothing now, if it does not. */
function waitText({ isStarting, errors, isBad, offers }: NoteFacts) {
  if (isStarting) {
    return "Saving and checking the test.";
  }
  if (errors > 0) {
    return "Fix the errors first.";
  }
  if (isBad) {
    return "Fix the input first.";
  }
  if (offers.some(({ isAllowed }) => !isAllowed)) {
    return "Allow the model first.";
  }
  return offers.some(({ grant }) => !grant) ? "Fix the requests or the tokens first." : undefined;
}

function callsText({ writes, reads, offers }: NoteFacts) {
  if (writes.length > 0) {
    return writes.map(({ node }) => node.target).join(", ") + " will change real data.";
  }
  const calls = [
    reads > 0 && counted(reads, "live read"),
    offers.length > 0 && counted(offers.length, "prompt task"),
  ].filter(Boolean);
  return calls.length > 0 ? [...calls, "no live writes."].join(", ") : "No live calls outside Quasit.";
}

export function noteWords(facts: NoteFacts): NoteWords {
  const count = facts.writes.length;
  const wait = waitText(facts);
  return {
    label: count > 0 ? "Run test with " + counted(count, "live write") : "Run test",
    risk: count > 0,
    note: wait ?? callsText(facts),
    warn: wait === undefined && count > 0,
    disabled: wait !== undefined,
  };
}
