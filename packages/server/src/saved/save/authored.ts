import { createHash } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import type { AuthoredField } from "../commands/bounds.js";
import type { TaskText } from "../commands/request.js";
import { authoredDigest } from "../identity/digest.js";
import type { Digest, ObjectId } from "../identity/ids.js";
import type { LinkedBinding, ProposedBinding } from "../link/target.js";

import { decodeFields, encodeFields } from "./fields.js";
import { decodeTool, encodePins, encodeTool } from "./link-text.js";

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
 * A task is these fields as `encodeFields` writes them: the form, name and driver, then each text of `writtenFields` in
 * that order, then one for each tool, in order, as `encodeTool` writes it. Change the number whenever this changes.
 */
const taskForm = "quasit saved task 2";

/** The order in which the texts of a task are stored and digested. */
const writtenFields = [
  "source",
  "options",
  "description",
  "inputSchemaText",
  "outputSchemaText",
  "limitsText",
] as const satisfies readonly AuthoredField[];

/** A case is these fields: the form, then name, the ID of the task that owns it, and the text of its input. */
const caseForm = "quasit saved case 1";

const textsOf = (task: TaskText) => writtenFields.map(field => task[field]);

export const encodeTask = (task: TaskFields<LinkedBinding>) =>
  encodeFields([taskForm, task.name, task.driver, ...textsOf(task), ...task.tools.map(encodeTool)]);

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

function driverOf(text: string | undefined): TaskText["driver"] {
  if (text !== "typescript" && text !== "inference") {
    throw new TypeError("Another driver");
  }
  return text;
}

export const decodeTask = (bytes: Uint8Array): TaskFields<LinkedBinding> =>
  readStored(() => {
    const [name, driver, ...rest] = decodeForm(taskForm, bytes);
    if (name === undefined || rest.length < writtenFields.length) {
      throw new TypeError("A field is missing");
    }
    const texts = Object.fromEntries(writtenFields.map((field, index) => [field, rest[index]]));
    const tools = rest.slice(writtenFields.length).map(decodeTool);
    return { name, driver: driverOf(driver), ...(texts as Record<AuthoredField, string>), tools };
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
export const taskDigest = (task: TaskFields<LinkedBinding>) =>
  authoredDigest(
    [task.driver, ...textsOf(task), ...task.tools.map(encodePins)].map(part => Buffer.from(part)),
    task.tools,
  );

export const caseDigest = (authored: Uint8Array) =>
  createHash("sha256").update("quasit saved case digest 1\0").update(authored).digest("hex") as Digest;
