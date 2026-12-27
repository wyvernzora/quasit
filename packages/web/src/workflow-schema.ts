import type { ContractsAnswer } from "./may-call.js";
import type { Workflow } from "./settings.js";

type Schema = Readonly<Record<string, unknown>>;

const isSchema = (value: unknown): value is Schema =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const propertiesOf = (schema: unknown): Schema => {
  const properties = isSchema(schema) ? schema.properties : undefined;
  return isSchema(properties) ? properties : {};
};

/** The top-level keywords the server's check of a fixed input does not take, so a schema with one takes none. */
const refusing = [
  "$ref",
  "const",
  "enum",
  "allOf",
  "anyOf",
  "oneOf",
  "not",
  "if",
  "then",
  "else",
  "dependencies",
  "dependentRequired",
  "dependentSchemas",
  "patternProperties",
  "propertyNames",
  "minProperties",
  "maxProperties",
];

/** A field of a form made from a schema: a select of its `enum`, a number, a checkbox, a JSON text or a plain text. */
export interface Field {
  readonly name: string;
  readonly kind: "enum" | "number" | "boolean" | "json" | "text";
  readonly options: readonly string[];
  readonly optional: boolean;
  /** The property's description, its choices, or its type. */
  readonly help: string;
}

function fieldOf(name: string, property: unknown, required: readonly unknown[]): Field {
  const schema = isSchema(property) ? property : {};
  const options = Array.isArray(schema.enum) ? schema.enum.map(String) : [];
  const type = typeof schema.type === "string" ? schema.type : "";
  const kind = options.length
    ? "enum"
    : type === "number" || type === "integer"
      ? "number"
      : type === "boolean"
        ? "boolean"
        : type === "object" || type === "array"
          ? "json"
          : "text";
  const described = typeof schema.description === "string" ? schema.description : "";
  const help = described || (options.length ? "One of " + options.join(", ") : type || "Any value");
  return { name, kind, options, optional: !required.includes(name), help };
}

/**
 * The fields of a form made from an object schema, one per property but those `leave` names, in the schema's order.
 * A schema with a top-level keyword the server's check does not take gets none.
 */
export function fieldsOf(schema: unknown, leave: readonly string[] = []): Field[] {
  if (!isSchema(schema) || refusing.some(keyword => keyword in schema)) return [];
  const required = Array.isArray(schema.required) ? schema.required : [];
  return Object.entries(propertiesOf(schema))
    .filter(([name]) => !leave.includes(name))
    .map(([name, property]) => fieldOf(name, property, required));
}

const taskTools = (contracts: ContractsAnswer) => contracts.tools.filter(tool => tool.kind === "task");

/** The tasks a workflow can start: those whose input schema declares `items`. */
export const startable = (contracts: ContractsAnswer) =>
  taskTools(contracts)
    .filter(tool => "items" in propertiesOf(tool.input))
    .map(tool => tool.name);

/** The tasks a workflow can poll: those whose output schema declares `items` as an array. */
export const pollable = (contracts: ContractsAnswer) =>
  taskTools(contracts)
    .filter(tool => {
      const items = propertiesOf(tool.output).items;
      return isSchema(items) && items.type === "array";
    })
    .map(tool => tool.name);

/** A task's input schema, `undefined` when the contracts list no such task. */
export const inputOf = (contracts: ContractsAnswer, task: string) =>
  taskTools(contracts).find(tool => tool.name === task)?.input;

/** The fields of a workflow's fixed input: its task's input but `items`, `undefined` for a task the contracts lack. */
export function inputFields(contracts: ContractsAnswer, task: string) {
  const input = inputOf(contracts, task);
  return input === undefined ? undefined : fieldsOf(input, ["items"]);
}

/** The fields of a poll's settings: what its source declares under `settings`, `undefined` for an unknown source. */
export function settingsFields(contracts: ContractsAnswer, source: string) {
  const input = inputOf(contracts, source);
  return input === undefined ? undefined : fieldsOf(propertiesOf(input).settings);
}

/** The fields of a workflow's form: its fixed input's, and its poll's settings, none for a schedule. */
export const formFields = (contracts: ContractsAnswer, { task, trigger }: Workflow) => ({
  input: inputFields(contracts, task),
  settings: trigger.source === "schedule" ? [] : settingsFields(contracts, trigger.source),
});
