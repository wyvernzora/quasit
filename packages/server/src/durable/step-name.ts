import { createHmac, hkdfSync } from "node:crypto";

import type { CallMode, Json } from "@quasit/core";

import { encodeJson } from "./encode-json.js";
import type { FrameKind } from "./frames/kinds.js";
import { isFrameKind } from "./frames/schemas.js";
import type { KeyRing } from "./key-ring.js";
import { pathPattern } from "./path.js";
import { RecordRefusal, refusalCodes } from "./refusal.js";

const pathRule = new RegExp(pathPattern);
const isPath = (path: unknown) => typeof path === "string" && pathRule.test(path);
const isKind = (kind: unknown) => typeof kind === "string" && isFrameKind(kind);
const isInteger = (value: number, least: number) => Number.isSafeInteger(value) && value >= least;

/** What a step acts on. No time, and no credential, belongs in it: either would change from one attempt to the next. */
export interface StepSubject {
  readonly target: string;
  readonly revision?: string;
  readonly mode?: CallMode;
  /** The exact input the target is given, after every pin and default. */
  readonly input?: Json;
}

export interface Step {
  /** The version of the order and the form in which runs write their steps. */
  readonly epoch: number;
  readonly path: string;
  readonly kind: FrameKind;
  /** The number of the step among those of its path and kind. */
  readonly ordinal: number;
  readonly subject: StepSubject;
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

/**
 * Names a run's steps: `<epoch>:<path>:<kind>:<ordinal>:<digest>`. The digest is an HMAC-SHA-256, in unpadded base64url,
 * of the `encodeJson` text of `{target, revision, mode, input}`, in that order and without the absent ones. Its key is
 * derived from the ring's with the lineage, so the name reveals nothing of the subject and two runs that do the same do
 * not show it. Two steps of one lineage with the same subject do: they have the same digest.
 */
export function stepNames({ keys, keyId, lineage, maxBytes }: StepNaming) {
  const ringKey = keys.key(keyId);
  if (!ringKey) {
    throw new RecordRefusal(refusalCodes.keyMissing);
  }
  const key = Buffer.from(hkdfSync("sha256", ringKey, lineage, "quasit step names", 32));
  return ({ epoch, path, kind, ordinal, subject }: Step) => {
    // These are in the name as they are, so anything else in their place would be readable.
    if (!isInteger(epoch, 1) || !isPath(path) || !isKind(kind) || !isInteger(ordinal, 0)) {
      throw new RecordRefusal(refusalCodes.invalid, "not a step's place");
    }
    const { target, revision, mode, input } = subject;
    const about = {
      target,
      ...(revision !== undefined && { revision }),
      ...(mode !== undefined && { mode }),
      ...(input !== undefined && { input }),
    };
    const digest = createHmac("sha256", key).update(encodeJson(about, maxBytes)).digest("base64url");
    return [epoch, path, kind, ordinal, digest].join(":");
  };
}
