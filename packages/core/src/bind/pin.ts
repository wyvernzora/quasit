import { Ajv } from "ajv";

import { compileForeignSchema } from "../schema/foreign/compile.js";
import { compileSchema } from "../schema/compile.js";
import { codes, QuasitError } from "../errors.js";
import type { SchemaTier } from "../invocation/interface.js";
import type { Json, JsonObject } from "../json.js";
import { type Snapshot, snapshotJson } from "../snapshot-json.js";
import type { ToolBinding } from "../task/manifest.js";

import type { BoundTool } from "./tools.js";

/** The values a binding fixes and the input schema its caller sees instead of the target's. */
export interface Pin {
  readonly values: JsonObject;
  readonly input: JsonObject;
}

// Removing a property under one of these could change what the rest of the schema means.
const entangled = [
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

// A call that sends a pinned key gets this validator, so the target refuses it like any input its schema rejects.
const refuse = new Ajv().compile<JsonObject>(false);

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The schema a caller sees once `pins` are fixed, checked with the compiler of the schema's tier: the schema must be an
 * object schema whose meaning removing a property cannot change, declare every pinned key and accept the values. Throws
 * a plain error that says nothing about the schema or the values when they do not fit.
 */
export function pinSchema(schema: JsonObject, pins: Json, tier?: SchemaTier): Pin {
  const failure = new Error("The pinned values do not fit the schema");
  const compile = tier === "foreign" ? compileForeignSchema : compileSchema;
  const { properties, required, ...rest } = schema;
  if (schema.type !== "object" || !isObject(properties) || !isObject(pins)) {
    throw failure;
  }
  const keys = Object.keys(pins);
  if (entangled.some(key => Object.hasOwn(schema, key)) || !keys.every(key => Object.hasOwn(properties, key))) {
    throw failure;
  }
  const kept = Object.entries(properties).filter(([key]) => !keys.includes(key));
  const narrowed = {
    ...schema,
    properties: Object.fromEntries(kept),
    ...(Array.isArray(required) && {
      required: required.filter(key => typeof key !== "string" || !keys.includes(key)),
    }),
  };
  try {
    const values = snapshotJson(pins).data;
    // The values hold every pinned key, and `required` can name keys that only the caller sends.
    if (!compile({ ...rest, properties })(values)) {
      throw failure;
    }
    compile(narrowed);
    return { values, input: narrowed };
  } catch {
    throw failure;
  }
}

/** The pinned input of a binding is at fault. The error names only the alias. */
export class PinError extends QuasitError {
  constructor(alias: string) {
    super(codes.invalid, "Invalid pinned input: " + alias);
  }
}

/** A binding's own copy, with its pins. Those that are not JSON data are refused. */
export function copyBinding({ with: pins, ...binding }: ToolBinding): ToolBinding {
  const copy = structuredClone(binding);
  if (pins === undefined) {
    return copy;
  }
  try {
    return { ...copy, with: snapshotJson(pins).data };
  } catch {
    throw new PinError(binding.alias);
  }
}

/**
 * Check a binding's pins against its target's input schema with the target's own compiler and return the alias's
 * bound tool. The pin lives on a copy, so the cached target and every other alias of it stay as they are. The error
 * names only the alias, because a source's schema can carry server text.
 */
export function pinBinding(bound: BoundTool, binding: ToolBinding, schema: JsonObject, tier?: SchemaTier): BoundTool {
  const pins = binding.with;
  if (pins === undefined || (isObject(pins) && Object.keys(pins).length === 0)) {
    return bound;
  }
  const failure = new PinError(binding.alias);
  if ("tool" in bound && "untyped" in bound.tool) {
    // A tool bound without its source and without an expected contract: the values are fixed, unchecked.
    if (!isObject(pins)) {
      throw failure;
    }
    return { ...bound, pin: { values: snapshotJson(pins).data, input: schema } };
  }
  try {
    return { ...bound, pin: pinSchema(schema, pins, tier) };
  } catch {
    throw failure;
  }
}

/** A call on the input that its target would receive. */
export interface PinnedCall {
  readonly target: BoundTool;
  readonly input: Snapshot;
  /** The pins could not be merged into what was sent, which is then the input, and any target refuses it. */
  readonly pinConflict?: true;
}

/** Merge the alias's pins into a call's arguments. Neither side ever overrides the other. */
export function pinCall(bound: BoundTool, args: JsonObject): PinnedCall {
  const sent = snapshotJson(args);
  const { pin } = bound;
  if (!pin) {
    return { target: bound, input: sent };
  }
  const { data } = sent;
  if (!isObject(data) || Object.keys(pin.values).some(key => Object.hasOwn(data, key))) {
    return { target: { ...bound, input: refuse }, input: sent, pinConflict: true };
  }
  return { target: bound, input: snapshotJson({ ...data, ...pin.values }) };
}
