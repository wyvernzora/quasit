import { signedZero } from "../encode-json.js";

/** The parts that the schemas of frames are made of. */
export type Schema = Readonly<Record<string, unknown>>;

export const text = { type: "string" };
export const json = { type: "object" };
export const flag = { const: true };
export const count = { type: "integer", minimum: 0 };
export const sha256 = { type: "string", pattern: "^[0-9a-f]{64}$" };

/** An object of these members and no other, each required unless `optional` holds it. */
export const closed = (required: Schema, optional: Schema = {}) => ({
  type: "object",
  additionalProperties: false,
  required: Object.keys(required),
  properties: { ...required, ...optional },
});

/** The one schema whose `tag` the value has, so that a refusal names that schema's rule. */
export const tagged = (tag: string, oneOf: readonly Schema[]) => ({
  type: "object",
  discriminator: { propertyName: tag },
  oneOf,
});

/** A list of which no two items have the very same values at all of `keys`, each a member or the path to one. */
export const listOf = (items: Schema, ...keys: readonly string[]) => ({ type: "array", items, distinct: keys });

const valueAt = (item: unknown, key: string) =>
  key.split("/").reduce((value, member) => (value as Record<string, unknown> | undefined)?.[member], item);

/** At most this many UTF-16 units. The `maxLength` of a schema counts code points. */
export const maxUnits = {
  keyword: "maxUnits",
  type: "string",
  schemaType: "number",
  validate: (most: number, value: string) => value.length <= most,
} as const;

const textOf = (item: unknown, keys: readonly string[]) => {
  const values = keys.map(key => valueAt(item, key));
  return JSON.stringify(values, signedZero);
};

/** The keyword of `listOf`, for Ajv. */
export const distinct = {
  keyword: "distinct",
  type: "array",
  schemaType: "array",
  validate: (keys: readonly string[], items: readonly unknown[]) =>
    new Set(items.map(item => textOf(item, keys))).size === items.length,
} as const;
