import type { JsonObject } from "@quasit/core";

/**
 * The key-value tools' contracts. Their bounds make the engine refuse a call outside them as `invalid` before the store
 * sees it. A manifest pins `namespace` on every binding, so no caller ever sees it.
 */
const namespace = { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,63}$" };
const key = { type: "string", minLength: 1, maxLength: 512 };
const value = { description: "Any JSON value, null included" };
const ttlSeconds = {
  type: "integer",
  minimum: 1,
  maximum: 31536000,
  description: "Seconds until the entry expires. Without it the entry never expires",
};
const prefix = { type: "string", maxLength: 512, description: "Only keys that start with this. Default: every key" };
const after = { type: "string", maxLength: 512, description: "Only keys after this one: the next of an earlier page" };
const limit = { type: "integer", minimum: 1, maximum: 1000, description: "At most this many entries. Default: 100" };
const entry = { type: "object", properties: { key, value }, required: ["key", "value"], additionalProperties: false };
const entries = { type: "array", items: entry };
const next = { type: "string", description: "Present when more entries follow: pass it as after for the next page" };
const found = { type: "boolean" };
const empty = { type: "object", additionalProperties: false };

function input(properties: JsonObject, required: string[]): JsonObject {
  return { type: "object", properties, required, additionalProperties: false };
}

export const getContract = {
  name: "kv/get",
  description:
    "Read the value that kv/set saved under a key, which an earlier run may have saved. Answers found true with the " +
    "value, or found false when nothing is saved under the key or its time-to-live has passed. A saved null is found " +
    "with the value null.",
  input: input({ namespace, key }, ["namespace", "key"]),
  output: {
    type: "object",
    properties: { found, value },
    required: ["found"],
    additionalProperties: false,
  },
};

export const setContract = {
  name: "kv/set",
  description:
    "Save a JSON value under a key, so that later calls and later runs can read it, for example when an item was " +
    "last looked at or a note about it. Replaces what the key held, value and expiry. With ttlSeconds the entry " +
    "expires that many seconds from now; without, it never expires. This is no lock: when two runs set one key, " +
    "the last one wins.",
  input: input({ namespace, key, value, ttlSeconds }, ["namespace", "key", "value"]),
  output: empty,
};

export const deleteContract = {
  name: "kv/delete",
  description: "Remove the entry saved under a key. Removing a key that holds nothing does nothing.",
  input: input({ namespace, key }, ["namespace", "key"]),
  output: empty,
};

export const listContract = {
  name: "kv/list",
  description:
    "List the saved entries whose key starts with prefix, in order of the key by Unicode code point, leaving out " +
    "entries whose time-to-live has passed. Returns at most limit entries, 100 by default. When more follow, the " +
    "answer has next: call again with the same prefix and next as after for the following page. Without next the " +
    "listing is complete.",
  input: input({ namespace, prefix, after, limit }, ["namespace"]),
  output: {
    type: "object",
    properties: { entries, next },
    required: ["entries"],
    additionalProperties: false,
  },
};
