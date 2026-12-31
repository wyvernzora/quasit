import { createHash } from "node:crypto";

import { codes, type Json, type JsonObject, QuasitError } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";
import type { TaskText } from "../commands/request.js";
import { authoredDigest } from "../identity/digest.js";
import type { Digest, ObjectId } from "../identity/ids.js";
import type { Link, LinkedBinding, ProposedBinding } from "../link/target.js";

import { decodeFields, encodeFields } from "./fields.js";

/** What an author decides of a task. A tool can still be a choice by name. */
export interface TaskFields<Tool = ProposedBinding> extends TaskText {
  readonly name: string;
  readonly tools: readonly Tool[];
}

export interface CaseFields {
  readonly name: string;
  /** The task that owns it. */
  readonly taskId: ObjectId;
  /** JSON as text, as the options of a task. */
  readonly inputText: string;
}

/**
 * A task is these fields as `encodeFields` writes them: the form, then name, driver, source and options, then one for
 * each tool, in order. A tool is the JSON text of `[alias, spelling, target, revision, [input, output], with]`, with
 * null for what is absent, where a target is `[kind]`, `[kind, id]` or, for a connection, `[kind, id, tool]`. Change the
 * number whenever this changes.
 *
 * What a tool pins is kept as a value: neither the order of names that read as integers, which JavaScript sorts, nor
 * the spelling of a number is. A fraction with more digits than a double holds is rounded to the nearest one, so that
 * `0.12345678901234567890` is stored as `0.12345678901234568`.
 */
const taskForm = "quasit saved task 1";

/** A case is these fields: the form, then name, the ID of the task that owns it, and the text of its input. */
const caseForm = "quasit saved case 1";

const maxToolBytes = 16 * 1024 * 1024;

type TargetText = readonly [kind: Link["target"]["kind"], id?: ObjectId, tool?: string];
type PinsText = readonly [
  revision: string | null,
  expected: readonly [input: JsonObject, output: JsonObject] | null,
  pins: JsonObject | null,
];
type ToolText = readonly [alias: string, spelling: string, target: TargetText, ...pins: PinsText];

const jsonText = (value: ToolText | PinsText) => encodeJson(value as unknown as Json, maxToolBytes);

function targetText(target: Link["target"]): TargetText {
  switch (target.kind) {
    case "unresolved":
      return [target.kind];
    case "connection":
      return [target.kind, target.id, target.tool];
    default:
      return [target.kind, target.id];
  }
}

const pinsText = ({ revision, expected, with: pins }: LinkedBinding): PinsText => [
  revision ?? null,
  expected ? [expected.input, expected.output] : null,
  pins ?? null,
];

const toolText = (tool: LinkedBinding): ToolText => [
  tool.alias,
  tool.link.spelling,
  targetText(tool.link.target),
  ...pinsText(tool),
];

function toolOf(text: string): LinkedBinding {
  const [alias, spelling, [kind, id, tool], revision, expected, pins] = JSON.parse(text) as ToolText;
  const target = { kind, ...(id !== undefined && { id }), ...(tool !== undefined && { tool }) } as Link["target"];
  return {
    alias,
    link: { spelling, target },
    ...(revision !== null && { revision }),
    ...(expected && { expected: { input: expected[0], output: expected[1] } }),
    ...(pins && { with: pins }),
  };
}

export const encodeTask = ({ name, driver, source, options, tools }: TaskFields<LinkedBinding>) =>
  encodeFields([taskForm, name, driver, source, options, ...tools.map(tool => jsonText(toolText(tool)))]);

export const encodeCase = ({ name, taskId, inputText }: CaseFields) =>
  encodeFields([caseForm, name, taskId, inputText]);

function decodeForm(form: string, bytes: Uint8Array) {
  const [found, ...fields] = decodeFields(bytes);
  if (found !== form) {
    throw new TypeError("Another form");
  }
  return fields;
}

/** Nothing of what is stored is told, so there is no cause: a parser's error quotes the text. */
function readStored<Fields>(read: () => Fields) {
  try {
    return read();
  } catch {
    throw new QuasitError(codes.internal, "A saved version cannot be read");
  }
}

export const decodeTask = (bytes: Uint8Array): TaskFields<LinkedBinding> =>
  readStored(() => {
    const [name, driver, source, options, ...tools] = decodeForm(taskForm, bytes);
    if (name === undefined || driver === undefined || source === undefined || options === undefined) {
      throw new TypeError("A field is missing");
    }
    return { name, driver: driver as TaskText["driver"], source, options, tools: tools.map(toolOf) };
  });

export const decodeCase = (bytes: Uint8Array): CaseFields =>
  readStored(() => {
    const [name, taskId, inputText, ...rest] = decodeForm(caseForm, bytes);
    if (name === undefined || taskId === undefined || inputText === undefined || rest.length > 0) {
      throw new TypeError("Not the fields of a case");
    }
    return { name, taskId: taskId as ObjectId, inputText };
  });

/** Without the name, which every member of a set has beside this digest, so that a rename leaves it as it is. */
export function taskDigest({ driver, source, options, tools }: TaskFields<LinkedBinding>) {
  const pins = tools.map(tool => jsonText(pinsText(tool)));
  return authoredDigest(
    [driver, source, options, ...pins].map(part => Buffer.from(part)),
    tools,
  );
}

export const caseDigest = (authored: Uint8Array) =>
  createHash("sha256").update("quasit saved case digest 1\0").update(authored).digest("hex") as Digest;
