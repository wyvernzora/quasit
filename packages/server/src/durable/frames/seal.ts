import type { Json } from "@quasit/core";

import { encodeJson } from "../encode-json.js";
import { modelStepBytes, receiptRoom } from "../journal/ceilings.js";
import type { KeyRing } from "../key-ring.js";
import { RecordRefusal, refusalCodes } from "../refusal.js";
import { openRecord, type Operation, sealRecord } from "../sealed-record.js";

import type { FrameBodies, FrameKind } from "./kinds.js";
import { checkRules } from "./schemas.js";

/** The version of every kind's schema but `run`. Any change to one of these is another version of them all. */
export const frameVersion = 11;

/**
 * That of a run of saved tasks, whose argument is read for as long as the run is kept. It changes only with the schema
 * of `run` itself, which shares parts with others, or with the form that all frames have.
 */
const savedRunVersion = 1;

/** The one version in which frames of a kind are sealed and opened. */
export const versionOf = (kind: FrameKind) => (kind === "run" ? savedRunVersion : frameVersion);

/** Which frame: its kind, and the path of the call it belongs to. */
export interface FrameHead<K extends FrameKind> {
  readonly kind: K;
  readonly path: string;
  /** The step that keeps the frame. Absent for one that no step keeps: a run's envelope and its result. */
  readonly operation?: Operation;
}

/** The frame of a step. */
export interface StepHead<K extends FrameKind> extends FrameHead<K> {
  readonly operation: Operation;
}

export interface FrameSealing {
  readonly keys: KeyRing;
  /** The ID that the run and its forks share. */
  readonly lineage: string;
  /**
   * The most bytes the frame's text may have, beside the room of a result for its receipt. It is on the encoded text,
   * which can be longer than what it came from. The steps of a request to a model have a ceiling of their own.
   */
  readonly maxBytes: number;
}

function ceilingOf(kind: FrameKind, maxBytes: number) {
  if (kind === "ask" || kind === "answer") {
    return modelStepBytes;
  }
  return kind === "result" ? maxBytes + receiptRoom : maxBytes;
}

/** Where a frame is sealed for, and how. */
function sealingOf({ kind, path, operation }: FrameHead<FrameKind>, { keys, lineage, maxBytes }: FrameSealing) {
  const place = { lineage, path, kind, version: versionOf(kind), ...(operation && { operation }) };
  return { place, keys, maxBytes: ceilingOf(kind, maxBytes) };
}

/** The one string to store for a frame. A frame that could not be read back is refused here instead. */
export async function sealFrame<K extends FrameKind>(head: FrameHead<K>, body: FrameBodies[K], sealing: FrameSealing) {
  const { place, keys, maxBytes } = sealingOf(head, sealing);
  return sealRecord(frameText(head, body, maxBytes), place, { keys, maxBytes });
}

/** The text of a frame that can be read back. */
export function frameText<K extends FrameKind>({ kind, path }: FrameHead<K>, body: FrameBodies[K], maxBytes: number) {
  const text = encodeJson({ kind, version: versionOf(kind), path, body } as unknown as Json, maxBytes);
  // The text is what is read back, and it can lack a member that the body has.
  checkRules(kind, parsed(text));
  return text;
}

/** Undefined for a text that is not JSON. The parser's own error quotes the text, so it goes no further. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The body of the frame that was sealed for this head and lineage. A frame that opens and then names another kind,
 * version or path than the ones it was sealed for was not written by `sealFrame`, and is refused too.
 */
export async function openFrame<K extends FrameKind>(sealed: unknown, head: FrameHead<K>, sealing: FrameSealing) {
  const { place, keys, maxBytes } = sealingOf(head, sealing);
  const frame = parsed(await openRecord(sealed, place, { keys, maxBytes }));
  if (typeof frame !== "object" || frame === null) {
    throw new RecordRefusal(refusalCodes.invalid, "not a JSON object");
  }
  for (const member of ["kind", "version", "path"] as const) {
    if ((frame as Record<string, unknown>)[member] !== place[member]) {
      throw new RecordRefusal(refusalCodes.mismatch, member);
    }
  }
  checkRules(head.kind, frame);
  return (frame as unknown as { readonly body: FrameBodies[K] }).body;
}
