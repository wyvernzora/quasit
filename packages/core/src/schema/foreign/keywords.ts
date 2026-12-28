import { str, type Ajv, type KeywordErrorDefinition } from "ajv";
import type { Ajv2020 } from "ajv/dist/2020.js";

type Members = Record<string, unknown>;

/** Equality of two JSON values, without recursion, so that a deep value cannot exhaust the stack. */
function same(a: unknown, b: unknown) {
  const pairs = [[a, b]];
  for (let pair = pairs.pop(); pair; pair = pairs.pop()) {
    const [x, y] = pair;
    if (typeof x !== "object" || typeof y !== "object" || x === null || y === null) {
      if (x !== y) {
        return false;
      }
      continue;
    }
    if (!queueMembers(x, y, pairs)) {
      return false;
    }
  }
  return true;
}

/** Queue each pair of members of two composite values to compare, or tell that the values differ. */
function queueMembers(x: object, y: object, pairs: unknown[][]) {
  if (Array.isArray(x) !== Array.isArray(y)) {
    return false;
  }
  const left = x as Members;
  const right = y as Members;
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) {
    return false;
  }
  for (const key of keys) {
    if (!Object.hasOwn(right, key)) {
      return false;
    }
    pairs.push([left[key], right[key]]);
  }
  return true;
}

/** Whether no two JSON values of a list are equal. A set tells scalars apart, including "__proto__". */
function distinct(items: readonly unknown[]) {
  if (new Set(items).size !== items.length) {
    return false;
  }
  const composite = items.filter(item => typeof item === "object" && item !== null);
  return composite.every((item, index) => !composite.some((other, at) => at > index && same(item, other)));
}

/** A number as an integer and the power of ten that divides it, read from its shortest decimal form. */
function decimal(value: number): [bigint, number] {
  const [mantissa = "", exponent = "0"] = String(value).split("e");
  const [whole = "", fraction = ""] = mantissa.split(".");
  return [BigInt(whole + fraction), fraction.length - Number(exponent)];
}

function multiple(of: number, value: number) {
  // JSON such as 1e400 parses to infinity, which has no decimal form.
  if (!Number.isFinite(of) || !Number.isFinite(value)) {
    return false;
  }
  const [step, stepScale] = decimal(of);
  const [digits, scale] = decimal(value);
  const shared = Math.max(stepScale, scale);
  return (digits * 10n ** BigInt(shared - scale)) % (step * 10n ** BigInt(shared - stepScale)) === 0n;
}

/**
 * Replace the keywords that Ajv checks in a way that fails on plain JSON.
 * - `uniqueItems`: Ajv indexes a plain object for scalars, which misses a repeated "__proto__", and compares
 *   other values with the equality described next. A schema may use it only over scalars, and a meta-schema
 *   uses it over any value, such as the entries of `enum`.
 * - `const` and `enum`: Ajv's equality calls a value's `toString` or `valueOf` member, which throws when
 *   that member is data.
 * - `multipleOf`: Ajv divides in binary, which misses decimal multiples such as 0.29 of 0.01, and its
 *   tolerance for that is a fixed distance that is too wide for small values and too narrow for large ones.
 * Each keeps Ajv's wording for its error, which an inference task's model reads to correct its arguments.
 */
export function jsonKeywords(ajv: Ajv | Ajv2020) {
  const unique = (wanted: boolean, items: readonly unknown[]) => !wanted || distinct(items);
  const repeated = "must NOT have duplicate items";
  const allowedValues = "must be equal to one of the allowed values";
  const step: KeywordErrorDefinition = { message: ({ schemaCode }) => str`must be multiple of ${schemaCode}` };
  const listed = (allowed: readonly unknown[], value: unknown) => allowed.some(item => same(item, value));
  return ajv
    .removeKeyword("uniqueItems")
    .addKeyword({ keyword: "uniqueItems", type: "array", validate: unique, error: { message: repeated } })
    .removeKeyword("const")
    .addKeyword({ keyword: "const", validate: same, error: { message: "must be equal to constant" } })
    .removeKeyword("enum")
    .addKeyword({ keyword: "enum", schemaType: "array", validate: listed, error: { message: allowedValues } })
    .removeKeyword("multipleOf")
    .addKeyword({ keyword: "multipleOf", type: "number", schemaType: "number", validate: multiple, error: step });
}
