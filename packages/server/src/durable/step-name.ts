import { createHmac, hkdfSync } from "node:crypto";

import type { Json, JournalStep } from "@quasit/core";

import { encodeJson } from "./encode-json.js";
import { isFrameKind } from "./frames/schemas.js";
import type { KeyRing } from "./key-ring.js";
import { pathPattern } from "./path.js";
import { RecordRefusal, refusalCodes } from "./refusal.js";

const pathRule = new RegExp(pathPattern);
const isPath = (path: unknown) => typeof path === "string" && pathRule.test(path);
const isKind = (kind: unknown) => typeof kind === "string" && isFrameKind(kind);
const isVersion = (value: number) => Number.isSafeInteger(value) && value >= 1;

export type StepSubject = JournalStep["subject"];

/** A step of an evaluation, as core gives it. */
export interface Step extends JournalStep {
  /** The version of the form in which the server writes a run's steps. Their `protocol` is core's. */
  readonly epoch: number;
}

export interface StepNaming {
  readonly keys: KeyRing;
  /**
   * The key that sealed the run's envelope, not the ring's current one, which may be another when the run is replayed.
   */
  readonly keyId: string;
  /** The ID that the run and its forks share. */
  readonly lineage: string;
  /** The most bytes the encoded subject may have. */
  readonly maxBytes: number;
}

/** The subject with its members in one order and without the absent ones. One that core adds does not compile here. */
function encodable({ alias, target, revision, mode, input, pinConflict, refusal, outcome }: StepSubject) {
  const members = { alias, target, revision, mode, input, pinConflict, refusal, outcome } satisfies Record<
    keyof StepSubject,
    unknown
  >;
  return Object.fromEntries(Object.entries(members).filter(([, value]) => value !== undefined)) as Json;
}

/**
 * Names a run's steps: `<epoch>:<protocol>:<path>:<kind>:<digest>`. The digest is an HMAC-SHA-256, in unpadded
 * base64url, of the `encodeJson` text of the subject. Its key is derived from the ring's with the lineage, so the name
 * reveals nothing of the subject and two runs that do the same do not show it. Two steps of one lineage with the same
 * subject do: they have the same digest.
 */
export function stepNames({ keys, keyId, lineage, maxBytes }: StepNaming) {
  const ringKey = keys.key(keyId);
  if (!ringKey) {
    throw new RecordRefusal(refusalCodes.keyMissing);
  }
  const key = Buffer.from(hkdfSync("sha256", ringKey, lineage, "quasit step names", 32));
  return ({ epoch, protocol, path, kind, subject }: Step) => {
    // These are in the name as they are, so anything else in their place would be readable.
    if (!isVersion(epoch) || !isVersion(protocol) || !isPath(path) || !isKind(kind)) {
      throw new RecordRefusal(refusalCodes.invalid, "not a step's place");
    }
    const digest = createHmac("sha256", key)
      .update(encodeJson(encodable(subject), maxBytes))
      .digest("base64url");
    return [epoch, protocol, path, kind, digest].join(":");
  };
}
