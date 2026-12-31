import { Ajv2020 } from "ajv/dist/2020.js";

import { type Json, type JsonObject } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";
import type { ObjectId } from "../identity/ids.js";
import type { Link, LinkedBinding } from "../link/target.js";

const maxToolBytes = 16 * 1024 * 1024;

/** `[kind]`, `[kind, id]` or, for a connection, `[kind, id, tool]`. */
type TargetText = readonly [kind: Link["target"]["kind"], id?: ObjectId, tool?: string];
type PinsText = readonly [
  revision: string | null,
  expected: readonly [input: JsonObject, output: JsonObject] | null,
  pins: JsonObject | null,
];
type LinkText = readonly [spelling: string, target: TargetText];
type ToolText = readonly [alias: string, spelling: string, target: TargetText, ...pins: PinsText];

type Schema = Readonly<Record<string, unknown>>;

const tuple = (...items: readonly Schema[]) => ({
  type: "array",
  prefixItems: items,
  items: false,
  minItems: items.length,
});
const nullable = (schema: Schema) => ({ anyOf: [{ type: "null" }, schema] });

const text = { type: "string" };
const object = { type: "object" };
const target = {
  oneOf: [
    tuple({ const: "unresolved" }),
    tuple({ enum: ["task", "builtin"] }, text),
    tuple({ const: "connection" }, text, text),
  ],
};

const ajv = new Ajv2020();
const isLinkText = ajv.compile<LinkText>(tuple(text, target));
const isToolText = ajv.compile<ToolText>(
  tuple(text, text, target, nullable(text), nullable(tuple(object, object)), nullable(object)),
);

/** What is stored, held to its form. Throws a plain error for anything else. */
function parsed<Value>(stored: string, isValue: (value: unknown) => value is Value): Value {
  const value: unknown = JSON.parse(stored);
  if (!isValue(value)) {
    throw new TypeError("Another form");
  }
  return value;
}

const jsonText = (value: LinkText | ToolText | PinsText) => encodeJson(value as unknown as Json, maxToolBytes);

function targetText(to: Link["target"]): TargetText {
  switch (to.kind) {
    case "unresolved":
      return [to.kind];
    case "connection":
      return [to.kind, to.id, to.tool];
    default:
      return [to.kind, to.id];
  }
}

const targetOf = ([kind, id, tool]: TargetText) =>
  ({ kind, ...(id !== undefined && { id }), ...(tool !== undefined && { tool }) }) as Link["target"];

const pinsOf = ({ revision, expected, with: pins }: LinkedBinding): PinsText => [
  revision ?? null,
  expected ? [expected.input, expected.output] : null,
  pins ?? null,
];

/** The JSON text of `[spelling, target]`. */
export const encodeLink = ({ spelling, target: to }: Link) => jsonText([spelling, targetText(to)]);

export function decodeLink(stored: string): Link {
  const [spelling, to] = parsed(stored, isLinkText);
  return { spelling, target: targetOf(to) };
}

/** What a tool pins, alone. */
export const encodePins = (tool: LinkedBinding) => jsonText(pinsOf(tool));

/**
 * The JSON text of `[alias, spelling, target, revision, [input, output], with]`, with null for what is absent.
 *
 * What a tool pins is kept as a value: neither the order of names that read as integers, which JavaScript sorts, nor
 * the spelling of a number is. A fraction with more digits than a double holds is rounded to the nearest one, so that
 * `0.12345678901234567890` is stored as `0.12345678901234568`.
 */
export const encodeTool = (tool: LinkedBinding) =>
  jsonText([tool.alias, tool.link.spelling, targetText(tool.link.target), ...pinsOf(tool)]);

export function decodeTool(stored: string): LinkedBinding {
  const [alias, spelling, to, revision, expected, pins] = parsed(stored, isToolText);
  return {
    alias,
    link: { spelling, target: targetOf(to) },
    ...(revision !== null && { revision }),
    ...(expected && { expected: { input: expected[0], output: expected[1] } }),
    ...(pins && { with: pins }),
  };
}
