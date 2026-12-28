import { invalid, pointer } from "../invalid.js";
import type { Json } from "../../json.js";

/**
 * Validating one value node evaluates each subschema once per path of references that reaches it, so this bounds
 * how many apply to a node, though not what each costs to check. Heavy reuse, such as hundreds of references to one
 * definition, still fits. A chain of 12 definitions that each refer twice to the one before exceeds it.
 */
const maxExpansion = 10000;

// A JSON Pointer fragment in characters that the validator's URI resolver and this inspector read the same way.
const sameDocument = /^#(?:\/(?:[A-Za-z0-9\-._~!$&'()*+,;=:@]|%[0-9A-Fa-f]{2})*)*$/;

// Decode each segment as Ajv does, then re-escape it as an inspected location would be.
function target(ref: Json) {
  if (typeof ref !== "string" || !sameDocument.test(ref)) {
    return undefined;
  }
  try {
    const segments = ref.slice(1).split("/").slice(1).map(decodeURIComponent);
    return segments.map(segment => "/" + pointer(segment.replaceAll("~1", "/").replaceAll("~0", "~"))).join("");
  } catch {
    return undefined;
  }
}

function resolveTargets(refs: ReadonlyMap<string, Json>, children: ReadonlyMap<string, unknown>, path: string) {
  const targets = new Map<string, string>();
  for (const [at, ref] of refs) {
    const found = target(ref);
    if (found === undefined || !children.has(found)) {
      throw invalid("Unresolvable reference at " + path + at + "/$ref");
    }
    targets.set(at, found);
  }
  return targets;
}

/**
 * Resolve every reference to an inspected subschema, so nothing it reaches escapes the caps. Reject recursion, which
 * can multiply the work of validating at each level of the value, and bound how many subschemas can apply to one
 * value node.
 *
 * @param children The subschemas each inspected location applies, keyed by JSON Pointer within the document.
 * @param definitions The subschemas each inspected location declares under `$defs` or `definitions`.
 * @param refs The `$ref` of each inspected location that has one.
 */
export function checkReferences(
  children: ReadonlyMap<string, readonly string[]>,
  definitions: ReadonlyMap<string, readonly string[]>,
  refs: ReadonlyMap<string, Json>,
  path: string,
) {
  const targets = resolveTargets(refs, children, path);
  const sizes = new Map<string, number>();
  const open = new Set<string>();
  // `via` is the last reference followed to reach `at`. Every cycle passes through one.
  function size(at: string, via: string): number {
    const known = sizes.get(at);
    if (known !== undefined) {
      return known;
    }
    if (open.has(at)) {
      throw invalid(("Recursive reference at " + path + via).slice(0, 512));
    }
    open.add(at);
    let total = 1;
    for (const child of children.get(at) ?? []) {
      total += size(child, via);
    }
    // Each definition is checked and bounded by itself. It counts where a reference uses it.
    for (const child of definitions.get(at) ?? []) {
      size(child, via);
    }
    const next = targets.get(at);
    if (next !== undefined) {
      total += size(next, at + "/$ref");
    }
    open.delete(at);
    if (total > maxExpansion) {
      throw invalid(`Exceeded ${String(maxExpansion)} subschemas expanded through references.`);
    }
    sizes.set(at, total);
    return total;
  }
  size("", "");
}
