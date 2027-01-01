import { createHash } from "node:crypto";

import { codes, QuasitError } from "@quasit/core";

import type { AuthoredField } from "../commands/bounds.js";
import type { CaseText, FixtureText, TaskText } from "../commands/request.js";
import { authoredDigest } from "../identity/digest.js";
import type { Digest, ObjectId } from "../identity/ids.js";
import type { Link, LinkedBinding, ProposedBinding, Selection } from "../link/target.js";

import { decodeFields, encodeFields } from "./fields.js";
import { decodeLink, decodeTool, encodeLink, encodePins, encodeTool } from "./link-text.js";

/** What an author decides of a task. A tool can still be a choice by name. */
export interface TaskFields<Tool = ProposedBinding> extends TaskText {
  readonly name: string;
  readonly tools: readonly Tool[];
}

/** An answer that a case has for the calls of one target, which can still be a choice by name. */
export type Fixture<To = Link | Selection> = FixtureText & { readonly link: To };

export interface CaseFields<Answer = Fixture> extends CaseText {
  readonly name: string;
  /** The task that owns it. */
  readonly taskId: ObjectId;
  /** A call gets the one recorded for its very input, or else the `mock`. They allow no call to be made. */
  readonly fixtures: readonly Answer[];
}

/** A case as it is stored, in which each fixture has the exact thing that it stands in for, or none. */
export type StoredCase = CaseFields<Fixture<Link>>;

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

/**
 * A case is these fields: the form, name, the ID of the task that owns it, the text of its input, `compared` or
 * `not compared`, and the text of the expected output, which is empty where nothing is compared. Four follow for each
 * fixture, in order: its kind, its link as `encodeLink` writes it, its input, which is empty for a mock, and its output.
 */
const caseForm = "quasit saved case 2";

const fieldsOfFixture = 4;

const textsOf = (task: TaskText) => writtenFields.map(field => task[field]);

export const encodeTask = (task: TaskFields<LinkedBinding>) =>
  encodeFields([taskForm, task.name, task.driver, ...textsOf(task), ...task.tools.map(encodeTool)]);

const fixtureTexts = (fixture: Fixture<Link>) => [
  fixture.kind,
  encodeLink(fixture.link),
  fixture.kind === "recorded" ? fixture.inputText : "",
  fixture.outputText,
];

export const encodeCase = ({ name, taskId, inputText, expectedOutputText, fixtures }: StoredCase) =>
  encodeFields([
    ...[caseForm, name, taskId, inputText],
    ...(expectedOutputText === null ? ["not compared", ""] : ["compared", expectedOutputText]),
    ...fixtures.flatMap(fixtureTexts),
  ]);

/** Reads no more than the first `most` fields after the form. */
function decodeForm(form: string, bytes: Uint8Array, most = Infinity) {
  const [found, ...fields] = decodeFields(bytes, 1 + most);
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

function expectedIn(presence: string | undefined, text: string | undefined) {
  if (presence === "compared" && text !== undefined) {
    return text;
  }
  if (presence === "not compared" && text === "") {
    return null;
  }
  throw new TypeError("No expected output, nor that there is none");
}

function fixtureOf([kind, link, inputText, outputText]: readonly string[]): Fixture<Link> {
  if (link === undefined || inputText === undefined || outputText === undefined) {
    throw new TypeError("A fixture is cut short");
  }
  if (kind === "recorded") {
    return { kind, link: decodeLink(link), inputText, outputText };
  }
  if (kind === "mock" && inputText === "") {
    return { kind, link: decodeLink(link), outputText };
  }
  throw new TypeError("Another kind of fixture");
}

function fixturesOf(fields: readonly string[]) {
  const starts = Array.from({ length: Math.ceil(fields.length / fieldsOfFixture) }, (_, at) => at * fieldsOfFixture);
  return starts.map(start => fixtureOf(fields.slice(start, start + fieldsOfFixture)));
}

export const decodeCase = (bytes: Uint8Array): StoredCase =>
  readStored(() => {
    const [name, taskId, inputText, presence, expected, ...rest] = decodeForm(caseForm, bytes);
    if (name === undefined || taskId === undefined || inputText === undefined) {
      throw new TypeError("A field is missing");
    }
    const expectedOutputText = expectedIn(presence, expected);
    return { name, taskId: taskId as ObjectId, inputText, expectedOutputText, fixtures: fixturesOf(rest) };
  });

/** Whose case it is, without a look at its texts, which can be long. */
export const decodeCaseHead = (bytes: Uint8Array): Pick<StoredCase, "name" | "taskId"> =>
  readStored(() => {
    const [name, taskId] = decodeForm(caseForm, bytes, 2);
    if (name === undefined || taskId === undefined) {
      throw new TypeError("A field is missing");
    }
    return { name, taskId: taskId as ObjectId };
  });

/** Without the name, which every member of a set has beside this digest, so that a rename leaves it as it is. */
export const taskDigest = (task: TaskFields<LinkedBinding>) =>
  authoredDigest(
    [task.driver, ...textsOf(task), ...task.tools.map(encodePins)].map(part => Buffer.from(part)),
    task.tools,
  );

export const caseDigest = (authored: Uint8Array) =>
  createHash("sha256").update("quasit saved case digest 2\0").update(authored).digest("hex") as Digest;
