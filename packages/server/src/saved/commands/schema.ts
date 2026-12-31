import { Ajv2020 } from "ajv/dist/2020.js";

import type { SaveRequest } from "./request.js";

/** With the bound on each saved text, which an edit reads whole, it bounds how long one request holds the event loop. */
const maxEdits = 200;

const maxFixtures = 1000;

type Schema = Readonly<Record<string, unknown>>;

const object = (properties: Record<string, Schema>, ...optional: string[]) => ({
  type: "object",
  properties,
  required: Object.keys(properties).filter(name => !optional.includes(name)),
  additionalProperties: false,
});
const list = (items: Schema) => ({ type: "array", items });
const nullable = (schema: Schema) => ({ anyOf: [schema, { type: "null" }] });
const eitherOf = (...names: string[]) => ({ oneOf: names.map(name => ({ required: [name] })) });

const text = { type: "string" };
/** Short enough for an index, and without the character that Postgres does not store. */
const id = { type: "string", minLength: 1, maxLength: 200, pattern: "^[^\\u0000]+$" };
/** Not blank, and without control characters. */
const caseName = { type: "string", maxLength: 120, pattern: "^(?=[^]*\\S)[^\\p{Cc}]+$" };
const index = { type: "integer", minimum: 0, maximum: maxFixtures - 1 };
/** Not required here, so that its absence has a refusal of its own. */
const confirm = { type: "boolean" };

const caseOriginal = object({ caseId: id, versionId: id });
const originals = list({ oneOf: [object({ taskId: id, versionId: id }), caseOriginal] });

const tool = {
  ...object(
    {
      alias: { type: "string", pattern: "^(?!submit_response$)[a-zA-Z0-9_-]{1,64}$" },
      select: id,
      retain: id,
      revision: id,
      expected: object({ input: { type: "object" }, output: { type: "object" } }),
      with: { type: "object" },
    },
    ...["select", "retain", "revision", "expected", "with"],
  ),
  ...eitherOf("select", "retain"),
};
const fixture = (kind: string, texts: Record<string, Schema>) => ({
  ...object({ kind: { type: "string", const: kind }, select: id, retain: index, ...texts }, "select", "retain"),
  ...eitherOf("select", "retain"),
});
const anyFixture = {
  type: "object",
  discriminator: { propertyName: "kind" },
  required: ["kind"],
  oneOf: [fixture("recorded", { inputText: text, outputText: text }), fixture("mock", { outputText: text })],
};
const fixtures = { ...list(anyFixture), maxItems: maxFixtures };
const fields = {
  driver: { type: "string", enum: ["typescript", "inference"] },
  source: text,
  options: text,
  description: text,
  inputSchemaText: text,
  outputSchemaText: text,
  limitsText: text,
  tools: list(tool),
};

const edit = (op: string, properties: Record<string, Schema>, ...optional: string[]) =>
  object({ op: { type: "string", const: op }, ...properties }, ...optional);

const edits = [
  edit("createTask", { name: id, ...fields }, ...Object.keys(fields).filter(name => name !== "source")),
  { ...edit("editTask", { taskId: id, ...fields }, ...Object.keys(fields)), minProperties: 3 },
  edit("replace", { taskId: id, oldText: { type: "string", minLength: 1 }, newText: text }),
  edit("renameTask", { taskId: id, name: id }),
  edit("deleteTask", { taskId: id, cases: list(caseOriginal), confirm }, "confirm"),
  edit("discardTask", { taskId: id, liveVersionId: nullable(id), cases: list(caseOriginal), confirm }, "confirm"),
  {
    ...edit(
      "createCase",
      { taskId: id, taskName: id, name: caseName, inputText: text, expectedOutputText: text, fixtures },
      ...["taskId", "taskName", "expectedOutputText", "fixtures"],
    ),
    ...eitherOf("taskId", "taskName"),
  },
  {
    ...edit(
      "editCase",
      { caseId: id, inputText: text, expectedOutputText: nullable(text), fixtures },
      ...["inputText", "expectedOutputText", "fixtures"],
    ),
    minProperties: 3,
  },
  edit("renameCase", { caseId: id, name: caseName }),
  {
    ...edit("moveCase", { caseId: id, taskId: id, taskName: id }, "taskId", "taskName"),
    ...eitherOf("taskId", "taskName"),
  },
  edit("deleteCase", { caseId: id, confirm }, "confirm"),
  edit("discardCase", { caseId: id, liveVersionId: nullable(id), confirm }, "confirm"),
  edit("discardDraft", { draftId: id, liveId: id, confirm }, "confirm"),
];

const anyEdit = { type: "object", discriminator: { propertyName: "op" }, required: ["op"], oneOf: edits };
const sequence = { type: "string", pattern: "^(0|[1-9][0-9]{0,18})$" };

const request = object({
  installationId: id,
  restoreEpoch: sequence,
  requestId: text,
  draftSeq: sequence,
  codeSeq: sequence,
  versions: originals,
  reads: originals,
  absentNames: list(id),
  edits: { ...list(anyEdit), minItems: 1, maxItems: maxEdits },
});

/** Whether a value has the form of a request. What a schema cannot say is not checked, a missing `confirm` included. */
export const isSaveRequest = new Ajv2020({ discriminator: true }).compile<SaveRequest>(request);
