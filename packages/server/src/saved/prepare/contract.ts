import { codes, compileSchema, type JsonObject, QuasitError, type TaskLimits } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";
import { RecordRefusal } from "../../durable/refusal.js";
import { taskTextBytes } from "../commands/bounds.js";
import type { TaskText } from "../commands/request.js";
import { textProblem } from "../save/diagnostic.js";

import type { Diagnostic } from "./diagnostic.js";

/** What a task says for itself that it takes, gives and may use up. Nothing of what it calls is in it. */
export interface TaskContract {
  readonly description: string;
  readonly input: JsonObject;
  readonly output: JsonObject;
  /** Only those that its author set, zero included. Whatever runs the task decides the others. */
  readonly limits: Partial<TaskLimits>;
}

/** As core compiles a schema, but with the sign of a zero, as it is stored. */
const maxSchemaBytes = 32_768;

/** In the order in which a product has them. */
export const limitNames = [
  "timeoutMs",
  "maxDepth",
  "maxConcurrency",
  "maxToolCalls",
  "maxModelRequests",
  "maxTokens",
  "maxBytes",
] as const satisfies readonly (keyof TaskLimits)[];

const isLimitName = (name: string) => limitNames.some(known => known === name);

const isLimit = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** It stops at the bound, however large the schema is. */
function fitsSchema(schema: JsonObject) {
  try {
    encodeJson(schema, maxSchemaBytes);
    return true;
  } catch (error) {
    if (error instanceof RecordRefusal) {
      return false;
    }
    throw error;
  }
}

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSchema = (value: unknown) => isObject(value) && value.type === "object" && fitsSchema(value);

/** Whether it has the form of a contract. It does not compile the schemas, which takes long. */
export const isContract = ({ description, input, output, limits }: TaskContract) =>
  typeof description === "string" &&
  description.trim() !== "" &&
  Buffer.byteLength(description) <= taskTextBytes.description &&
  isSchema(input) &&
  isSchema(output) &&
  isObject(limits) &&
  Object.keys(limits).every(name => isLimitName(name) && isLimit(limits[name as keyof TaskLimits]));

/** The limits in one order, with a zero that has no sign, so that the same ones always are the same bytes. */
export const orderedLimits = (limits: Partial<TaskLimits>): Partial<TaskLimits> =>
  Object.fromEntries(
    limitNames.flatMap(name => {
      const limit = limits[name];
      return limit === undefined ? [] : [[name, limit + 0]];
    }),
  );

/** Nothing of the message of core is told, since it quotes the names in a schema. */
function schemaProblem(field: "inputSchemaText" | "outputSchemaText", text: string): Diagnostic | undefined {
  const schema = JSON.parse(text) as JsonObject;
  if (schema.type !== "object") {
    return { field, code: "schema_not_object", message: "Expected the type object at /type", pointer: "/type" };
  }
  if (!fitsSchema(schema)) {
    return { field, code: "schema_too_large", message: "This schema has more than 32 KiB" };
  }
  try {
    compileSchema(schema);
    return undefined;
  } catch (error) {
    if (!(error instanceof QuasitError && error.code === codes.invalid)) {
      throw error;
    }
    const message = "This schema has a keyword, a value or a nesting that a task cannot have";
    return { field, code: "schema_unsupported", message };
  }
}

function limitsProblem(text: string): Diagnostic | undefined {
  const field = "limitsText";
  const limits = JSON.parse(text) as JsonObject;
  // The key is not told: it may be anything, a pasted secret included.
  if (!Object.keys(limits).every(isLimitName)) {
    return { field, code: "unknown_limit", message: "There is no such limit" };
  }
  const wrong = limitNames.find(name => limits[name] !== undefined && !isLimit(limits[name]));
  return wrong && { field, code: "invalid_limit", message: "Expected a whole number from 0", pointer: "/" + wrong };
}

/** The first thing that keeps the texts from being a contract, the same each time. It compiles the schemas. */
export function contractProblem(task: TaskText): Diagnostic | undefined {
  const { description, inputSchemaText, outputSchemaText, limitsText } = task;
  return (
    textProblem("description", description) ??
    textProblem("inputSchemaText", inputSchemaText) ??
    schemaProblem("inputSchemaText", inputSchemaText) ??
    textProblem("outputSchemaText", outputSchemaText) ??
    schemaProblem("outputSchemaText", outputSchemaText) ??
    textProblem("limitsText", limitsText) ??
    limitsProblem(limitsText)
  );
}

/** The contract in texts that have no problem. */
export const contractIn = (task: TaskText): TaskContract => ({
  description: task.description,
  input: JSON.parse(task.inputSchemaText) as JsonObject,
  output: JSON.parse(task.outputSchemaText) as JsonObject,
  limits: orderedLimits(JSON.parse(task.limitsText) as Partial<TaskLimits>),
});
