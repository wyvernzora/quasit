import type { SavedTask } from "@quasit/api/internal";

import type { TextKey } from "../../draft/task-values.js";
import type { Schema } from "../../json/served-schema.js";

const count = (description: string) => ({ type: "integer", minimum: 0, description });
const number = { type: "number" };
const words = { type: "string" };
const part = { $ref: "#/definitions/part" };
const type = { $ref: "#/definitions/type" };
const closed = { type: "object", additionalProperties: false };

const keywords = {
  type: { description: "What kind of value it is", anyOf: [type, { type: "array", items: type, maxItems: 2 }] },
  description: { ...words, description: "What a caller reads of it" },
  title: words,
  properties: { type: "object", additionalProperties: part, description: "The schema of each property by its name" },
  required: { type: "array", items: words, description: "The properties that have to be given" },
  additionalProperties: {
    description: "Whether other properties are taken, or their schema",
    anyOf: [{ type: "boolean" }, part],
  },
  items: { ...part, description: "The schema of each item of a list" },
  enum: { type: "array", minItems: 1, description: "The only values taken" },
  const: { description: "The only value taken" },
  minimum: number,
  maximum: number,
  exclusiveMinimum: number,
  exclusiveMaximum: number,
  minLength: count("Of a text"),
  maxLength: count("Of a text"),
  pattern: { ...words, description: "A regular expression that a text has to match" },
  minItems: count("Of a list"),
  maxItems: count("Of a list"),
  minProperties: count("Of an object"),
  maxProperties: count("Of an object"),
};

/** What a task may say that it takes or gives: an object, by the keywords that the server takes. */
const contract: Schema = {
  ...closed,
  definitions: {
    type: { enum: ["object", "array", "string", "number", "integer", "boolean", "null"] },
    part: { ...closed, properties: keywords },
  },
  properties: { ...keywords, type: { const: "object" } },
  required: ["type"],
};

const limits: Schema = {
  ...closed,
  properties: {
    timeoutMs: count("How long a run may take, in milliseconds"),
    maxDepth: count("How deep its calls may be nested"),
    maxConcurrency: count("How many calls may run at once"),
    maxToolCalls: count("How many calls a run may make"),
    maxModelRequests: count("How often a run may ask a model"),
    maxTokens: count("How many tokens a run may use"),
    maxBytes: count("How many bytes a run may hold"),
  },
};

const reasoningEffort = {
  enum: ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
  description: "How long the model thinks before it answers",
};
const model = { ...words, description: "As provider/model" };

/** What the driver of a task can be told. Code takes no options. */
const options: Readonly<Record<SavedTask["driver"], Schema>> = {
  typescript: { ...closed, properties: {} },
  inference: { ...closed, properties: { model, reasoningEffort }, required: ["model"] },
};

const schemas: Readonly<Partial<Record<TextKey, Schema>>> = {
  inputSchemaText: contract,
  outputSchemaText: contract,
  limitsText: limits,
};

/** What a text of a task that is JSON can be. */
export const schemaOf = (key: TextKey, driver: SavedTask["driver"]) =>
  key === "options" ? options[driver] : schemas[key];
