import { exactJson } from "../../../format/exact-json.js";

interface ChangedValue {
  readonly path: string;
  readonly one: unknown;
  readonly other: unknown;
}

const isObject = (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value);

/** A key as it stands in a path, quoted where it could be read as more than one step or as words. */
const keyText = (key: string) => (/^[^\s."[]+$/.test(key) ? key : JSON.stringify(key));

function changedKeys(one: object, other: object, path: string): ChangedValue[] {
  const ofOne = new Map<string, unknown>(Object.entries(one));
  const ofOther = new Map<string, unknown>(Object.entries(other));
  const changed = [...new Set([...ofOne.keys(), ...ofOther.keys()])].flatMap(key =>
    changedValues(ofOne.get(key), ofOther.get(key), (path && path + ".") + keyText(key)),
  );
  const isReordered = changed.length === 0 && exactJson([...ofOne.keys()]) !== exactJson([...ofOther.keys()]);
  return isReordered ? [{ path: (path && path + ", ") + "order of keys", one, other }] : changed;
}

/** More differences than these in one array are an array that is another, or one in which something moved. */
const mostInArray = 20;

/**
 * What of two values differs: each by its path, whole unless both sides have an object there, or an array of the
 * same length that differs in few places.
 */
export function changedValues(one: unknown, other: unknown, path = ""): ChangedValue[] {
  if (Array.isArray(one) && Array.isArray(other) && one.length === other.length) {
    const changed = one.flatMap((item: unknown, at) => changedValues(item, other[at], path + "[" + String(at) + "]"));
    return changed.length > mostInArray ? [{ path, one, other }] : changed;
  }
  if (isObject(one) && isObject(other)) {
    return changedKeys(one as object, other as object, path);
  }
  return exactJson(one) === exactJson(other) ? [] : [{ path, one, other }];
}

/** A value of two that are compared, whole. */
export const valueText = (value: unknown) => (value === undefined ? "Not there" : exactJson(value));
