import { exactJson } from "../../../format/exact-json.js";

interface ChangedValue {
  readonly path: string;
  readonly one: unknown;
  readonly other: unknown;
}

const isObject = (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value);

/** A key as it stands in a path, quoted where it could be read as more than one key or as words. */
const keyText = (key: string) => (/^[^\s."]+$/.test(key) ? key : JSON.stringify(key));

/** What of two objects differs: each value by its path of keys, whole unless both sides have an object there. */
export function changedValues(one: unknown, other: unknown, path = ""): ChangedValue[] {
  if (!isObject(one) || !isObject(other)) {
    return exactJson(one) === exactJson(other) ? [] : [{ path, one, other }];
  }
  const ofOne = new Map<string, unknown>(Object.entries(one as object));
  const ofOther = new Map<string, unknown>(Object.entries(other as object));
  const changed = [...new Set([...ofOne.keys(), ...ofOther.keys()])].flatMap(key =>
    changedValues(ofOne.get(key), ofOther.get(key), (path && path + ".") + keyText(key)),
  );
  const isReordered = changed.length === 0 && exactJson([...ofOne.keys()]) !== exactJson([...ofOther.keys()]);
  return isReordered ? [{ path: (path && path + ", ") + "order of keys", one, other }] : changed;
}

/** A value of two that are compared, whole. */
export const valueText = (value: unknown) => (value === undefined ? "Not there" : exactJson(value));
