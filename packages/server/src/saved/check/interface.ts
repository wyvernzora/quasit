import { createHash } from "node:crypto";

import type { Json } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";
import type { Digest } from "../identity/ids.js";

import type { Interface } from "./job.js";

/** Of two schemas, each of which core takes with at most 32 KiB. */
const maxTextBytes = 1024 * 1024;

function ordered(value: Json): Json {
  if (typeof value !== "object" || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(ordered);
  }
  const names = Object.keys(value).sort();
  // Not by assignment, which `__proto__` would not survive.
  return Object.fromEntries(names.map(name => [name, ordered(value[name] as Json)]));
}

/**
 * Of what a tool takes and gives, the same for two that core takes for one, so whatever the order of their members. The
 * description is no part of it, as a binding does not expect one. Reviews keep it, so its form cannot change.
 */
export const interfaceDigest = ({ input, output }: Pick<Interface, "input" | "output">) =>
  createHash("sha256")
    .update(encodeJson(["quasit saved tool interface 1", ordered(input), ordered(output)], maxTextBytes))
    .digest("hex") as Digest;
