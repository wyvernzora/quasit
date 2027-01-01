import { createHmac, hkdfSync } from "node:crypto";

import type { Json, JournalStep, SavedStep } from "@quasit/core";

import { encodeJson } from "./encode-json.js";
import { maxNameBytes, modelStepBytes } from "./journal/ceilings.js";
import type { KeyRing } from "./key-ring.js";
import { pathPattern } from "./path.js";
import { RecordRefusal, refusalCodes } from "./refusal.js";

const pathRule = new RegExp(pathPattern);
const isPath = (path: unknown) => typeof path === "string" && pathRule.test(path);
const isVersion = (value: number) => Number.isSafeInteger(value) && value >= 1;

/**
 * What a step is to its call. A task's open, entry and close span the steps of its calls, a leaf's open and result are
 * adjacent, and so are a request to a model and its answer.
 */
export const stepTags = {
  taskOpen: "task-open",
  taskEnter: "task-enter",
  taskClose: "task-close",
  leafOpen: "leaf-open",
  leafResult: "leaf-result",
  ask: "ask",
  answer: "answer",
} as const;

/** The parts of a step's name, as they are in it. */
export interface NamedStep {
  readonly epoch: number;
  readonly protocol: number;
  readonly path: string;
  readonly tag: (typeof stepTags)[keyof typeof stepTags];
  /** Equal for the open of a leaf and its result, and for a request and its answer. */
  readonly digest: string;
}

/** What a name says of its step, and what that is. */
const tagsInNames = {
  open: stepTags.taskOpen,
  enter: stepTags.taskEnter,
  close: stepTags.taskClose,
  call: stepTags.leafOpen,
  result: stepTags.leafResult,
  ask: stepTags.ask,
  answer: stepTags.answer,
} as const;

type TagInName = keyof typeof tagsInNames;

const isTag = (tag: unknown): tag is TagInName => typeof tag === "string" && Object.hasOwn(tagsInNames, tag);
const kindOf = (tag: TagInName) => (tag === "call" ? "open" : tag);
const tagOf = ({ kind, subject }: JournalStep): TagInName => (kind === "open" && subject.leaf ? "call" : kind);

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
  /** The most bytes the encoded subject may have, but that of a request to a model. */
  readonly maxBytes: number;
}

/** The subject with its members in one order and without the absent ones. One that core adds does not compile here. */
function encodable({ alias, target, revision, mode, leaf, input, pinConflict, refusal, outcome }: StepSubject) {
  const members = { alias, target, revision, mode, leaf, input, pinConflict, refusal, outcome } satisfies Record<
    keyof StepSubject,
    unknown
  >;
  return Object.fromEntries(Object.entries(members).filter(([, value]) => value !== undefined)) as Json;
}

/**
 * Names a run's steps: `<epoch>:<protocol>:<path>:<tag>:<digest>`. The tag is the step's kind, or `call` for the open
 * of a call that has a result beside it, so that the names alone show which calls have none. The digest is an HMAC-SHA-256, in unpadded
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
  return (step: Step) => {
    const { epoch, protocol, path, kind, subject } = step;
    const tag = tagOf(step);
    // These are in the name as they are, so anything else in their place would be readable.
    if (!isVersion(epoch) || !isVersion(protocol) || !isPath(path) || !isTag(tag)) {
      throw new RecordRefusal(refusalCodes.invalid, "not a step's place");
    }
    if (path.length > maxNameBytes) {
      throw new RecordRefusal(refusalCodes.tooLarge, "the path of a step");
    }
    const digest = createHmac("sha256", key)
      .update(encodeJson(encodable(subject), kind === "ask" || kind === "answer" ? modelStepBytes : maxBytes))
      .digest("base64url");
    return [epoch, protocol, path, tag, digest].join(":");
  };
}

/** The fields of a name. A number is in the one way to write it. */
const nameRule = /^([1-9]\d*):([1-9]\d*):([^:]*):([^:]*):([\w-]{43})$/;

/** Whether these 43 characters are the one way to write 32 bytes, which leaves two bits of the last unused. */
const isDigest = (text: string) => Buffer.from(text, "base64url").toString("base64url") === text;

/**
 * The parts of a name that `stepNames` can have given, of any versions, or nothing for any other text. The digest is
 * not checked against a subject, which the name does not have.
 */
export function decodeStepName(name: string): NamedStep | undefined {
  const [, epochText, protocolText, path = "", tag, digest = ""] = nameRule.exec(name) ?? [];
  const epoch = Number(epochText);
  const protocol = Number(protocolText);
  const isPlaced = path.length <= maxNameBytes && isPath(path);
  if (!isVersion(epoch) || !isVersion(protocol) || !isPlaced || !isTag(tag) || !isDigest(digest)) {
    return undefined;
  }
  return { epoch, protocol, path, tag: tagsInNames[tag], digest };
}

/** A saved step as core's journal has it. Nothing for a name that `decodeStepName` does not read. */
export function savedStepOf(name: string): SavedStep | undefined {
  const [, , , path = "", tag] = nameRule.exec(name) ?? [];
  return decodeStepName(name) && isTag(tag) ? { name, path, kind: kindOf(tag) } : undefined;
}
