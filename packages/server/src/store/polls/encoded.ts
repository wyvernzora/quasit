import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";

import { codes, type Json, QuasitError } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";
import { object } from "../../saved/check/answer.js";
import type { StreamEvidence } from "../../triggers/progress/stream.js";

/** Change it whenever the form of what is written changes, and go on to read the forms before it. */
const formVersion = 1;

/** As much as the sandbox of a source lets out in one answer. */
const maxBytes = 1_048_576;

/** The row of a source of an automation, which says itself whose evidence it has. */
export type SourceKey = Record<"automationId" | "sourceId", string>;

type SourceEvidence = Omit<StreamEvidence, keyof SourceKey>;

const form = { const: formVersion };
const text = { type: "string", minLength: 1 };
const evidence = {
  ...{ account: text, destination: text, sourceClosureDigest: text },
  ...{ format: text, contract: text, settingsDigest: text },
};
const ajv = new Ajv2020();
const isCursor = ajv.compile<{ readonly cursor: Json }>(object({ form, cursor: {} }));
const isStream = ajv.compile<SourceEvidence>(object({ form, ...evidence }));

const encode = (value: Json): Uint8Array => Buffer.from(encodeJson(value, maxBytes));

function decode<Stored>(bytes: Uint8Array, hasForm: ValidateFunction<Stored>) {
  let stored: unknown;
  try {
    stored = JSON.parse(Buffer.from(bytes).toString());
  } catch {
    stored = undefined;
  }
  if (!hasForm(stored)) {
    throw new QuasitError(codes.internal, "The stored progress of a trigger cannot be read");
  }
  return stored;
}

/** The UTF-8 of JSON text that reads back exactly. Throws a `RecordRefusal` for a cursor that is too large or too deep. */
export const encodeCursor = (cursor: Json) => encode({ form: formVersion, cursor });

export const decodeCursor = (bytes: Uint8Array) => decode(bytes, isCursor).cursor;

/** Of evidence of which nothing is missing. */
export function encodeStream(given: StreamEvidence) {
  const { account, destination, sourceClosureDigest, format, contract, settingsDigest } = given;
  const stream = { account, destination, sourceClosureDigest, format, contract, settingsDigest };
  return encode({ form: formVersion, ...stream } as Json);
}

export function decodeStream({ automationId, sourceId }: SourceKey, bytes: Uint8Array): StreamEvidence {
  const { account, destination, sourceClosureDigest, format, contract, settingsDigest } = decode(bytes, isStream);
  return { automationId, sourceId, account, destination, sourceClosureDigest, format, contract, settingsDigest };
}
