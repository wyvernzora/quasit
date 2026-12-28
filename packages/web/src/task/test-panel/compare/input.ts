import type { RunAnswer } from "../../../api/client.js";
import { callTree } from "../../../trace/call-tree.js";
import { sameJson } from "../../../workflow/config/conflict.js";

/**
 * Every value of an input with its path of keys, by that path as JSON, so that a key with a dot in it is not taken for
 * a nested one. An array is one value, and so is an empty object below the top, so that a value that changed to or
 * from one is seen.
 */
function values(
  value: unknown,
  path: readonly string[] = [],
  into = new Map<string, { path: string; value: unknown }>(),
) {
  const object = typeof value === "object" && value !== null && !Array.isArray(value);
  if (!object || (path.length && !Object.keys(value).length)) {
    return into.set(JSON.stringify(path), { path: path.join("."), value });
  }
  for (const [key, inner] of Object.entries(value)) {
    values(inner, [...path, key], into);
  }
  return into;
}

/**
 * The values of two runs' inputs that differ, each with its path of keys joined by dots and its value in either run,
 * none where it has no such value.
 */
export function changedInput(a: RunAnswer, b: RunAnswer) {
  const input = ({ events, run }: RunAnswer) => values(callTree(events, run.status)[0]?.input?.value);
  const ia = input(a);
  const ib = input(b);
  return [...new Set([...ia.keys(), ...ib.keys()])]
    .filter(key => !sameJson(ia.get(key)?.value, ib.get(key)?.value))
    .map(key => ({
      path: (ia.get(key) ?? ib.get(key))?.path ?? "",
      left: ia.get(key)?.value,
      right: ib.get(key)?.value,
    }));
}
