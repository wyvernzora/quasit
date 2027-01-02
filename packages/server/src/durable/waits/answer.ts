import { Ajv2020 } from "ajv/dist/2020.js";

import { closed, text } from "../frames/parts.js";
import type { KeyRing } from "../key-ring.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";
import { openRecord, type Operation, type RecordPlace, sealRecord } from "../sealed-record.js";

export interface WaitAnswer {
  readonly decision: "approved" | "refused";
  readonly actor: string;
  readonly note?: string;
}

export interface WaitingCall {
  readonly runId: string;
  readonly path: string;
  /** That of the call's saved `open` as the caller has read the step itself, never one from the row of the wait. */
  readonly operation: Operation;
}

const maxBytes = 16_384;

const isAnswer = new Ajv2020().compile<WaitAnswer>(
  closed({ decision: { enum: ["approved", "refused"] }, actor: text }, { note: text }),
);

/** No frame has this kind, so neither opens as the other. */
const placeOf = ({ runId, path, operation }: WaitingCall): RecordPlace => ({
  lineage: runId,
  path,
  kind: "wait answer",
  version: 1,
  operation,
});

/** The one string to store for an answer. It opens only for the same question at the same place of the run. */
export function sealAnswer({ decision, actor, note }: WaitAnswer, call: WaitingCall, keys: KeyRing) {
  return sealRecord(JSON.stringify({ decision, actor, note }), placeOf(call), { keys, maxBytes });
}

/** The answer that was sealed for the call. `sealed` is whatever the database held. */
export async function openAnswer(sealed: unknown, call: WaitingCall, keys: KeyRing) {
  const answer = parsed(await openRecord(sealed, placeOf(call), { keys, maxBytes }));
  if (!isAnswer(answer)) {
    throw new RecordRefusal(refusalCodes.invalid, isAnswer.errors?.[0]?.schemaPath);
  }
  return answer;
}

/** Undefined for a text that is not JSON. The parser's own error quotes the text, so it goes no further. */
function parsed(json: string): unknown {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}
