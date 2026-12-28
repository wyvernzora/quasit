/* eslint-disable max-lines -- Within the 250 lines that lint allows once the package is held to the code standard. */

import { codes, QuasitError } from "../../errors.js";
import type { Json } from "../../json.js";
import type { KeyValueStore } from "../key-value.js";

interface Entry {
  readonly text: string;
  readonly expiresAt: number | undefined;
}

/** Refuse the text a database text parameter would not carry unchanged, so that every adapter takes the same names. */
function validText(...values: unknown[]) {
  if (values.some(value => typeof value !== "string" || !value.isWellFormed() || value.includes("\0"))) {
    throw new QuasitError(codes.invalid, "Namespace, key, prefix or after is not valid text");
  }
}

/** The JSON text of a value, refusing what untyped callers can pass and the types forbid. */
function serialised(value: unknown, ttlSeconds: unknown) {
  if (ttlSeconds !== undefined && !Number.isFinite(ttlSeconds)) {
    throw new QuasitError(codes.invalid, "Time to live is not a finite number");
  }
  const text = JSON.stringify(value) as string | undefined;
  if (text === undefined) {
    throw new QuasitError(codes.invalid, "Value has no JSON text");
  }
  return text;
}

function validLimit(limit: unknown) {
  if (!Number.isSafeInteger(limit) || (limit as number) < 0) {
    throw new QuasitError(codes.invalid, "Limit is not a non-negative safe integer");
  }
}

/** A surrogate sorts above every other UTF-16 code unit, so that comparing ranks orders well-formed text by code point. */
function rank(unit: number) {
  if (unit >= 0xe000) {
    return unit - 0x800;
  }
  return unit >= 0xd800 ? unit + 0x2000 : unit;
}

function byCodePoint(a: string, b: string) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const difference = rank(a.charCodeAt(i)) - rank(b.charCodeAt(i));
    if (difference) {
      return difference;
    }
  }
  return a.length - b.length;
}

// An entry is gone from the instant its expiry is reached, as a lease is free then.
function live(entry: Entry, at: number) {
  return entry.expiresAt === undefined || entry.expiresAt > at;
}

function sweepExpired(namespaces: Map<string, Map<string, Entry>>, at: number) {
  for (const [name, entries] of namespaces) {
    for (const [stored, entry] of entries) {
      if (!live(entry, at)) {
        entries.delete(stored);
      }
    }
    if (!entries.size) {
      namespaces.delete(name);
    }
  }
}

function storeEntry(namespaces: Map<string, Map<string, Entry>>, namespace: string, key: string, entry: Entry) {
  const entries = namespaces.get(namespace) ?? new Map<string, Entry>();
  namespaces.set(namespace, entries);
  entries.set(key, entry);
}

interface Query {
  readonly prefix: string;
  readonly after: string | undefined;
  readonly limit: number;
}

function matching(entries: Iterable<[string, Entry]>, { prefix, after, limit }: Query, at: number) {
  return [...entries]
    .filter(([key, entry]) => key.startsWith(prefix) && live(entry, at))
    .filter(([key]) => after === undefined || byCodePoint(key, after) > 0)
    .sort(([a], [b]) => byCodePoint(a, b))
    .slice(0, limit);
}

/** Lost when the process ends. Values are kept as JSON text, so every read is a fresh copy. `now` is its only clock. */
export function inMemoryKeyValueStore(now: () => number = () => Date.now()): KeyValueStore {
  const namespaces = new Map<string, Map<string, Entry>>();
  return {
    get(namespace, key) {
      // An executor that throws rejects, so a refused call changes nothing.
      return new Promise(resolve => {
        validText(namespace, key);
        const entry = namespaces.get(namespace)?.get(key);
        resolve(entry && live(entry, now()) ? { value: JSON.parse(entry.text) as Json } : undefined);
      });
    },
    set(namespace, key, value, ttlSeconds) {
      return new Promise(resolve => {
        validText(namespace, key);
        // Serialised before the sweep, so a set that is refused or throws changes nothing.
        const text = serialised(value, ttlSeconds);
        const at = now();
        sweepExpired(namespaces, at);
        const expiresAt = ttlSeconds === undefined ? undefined : at + ttlSeconds * 1000;
        storeEntry(namespaces, namespace, key, { text, expiresAt });
        resolve();
      });
    },
    delete(namespace, key) {
      return new Promise(resolve => {
        validText(namespace, key);
        namespaces.get(namespace)?.delete(key);
        resolve();
      });
    },
    list(namespace, { prefix = "", after, limit }) {
      return new Promise(resolve => {
        validText(namespace, prefix, ...(after === undefined ? [] : [after]));
        validLimit(limit);
        const at = now();
        const found = matching(namespaces.get(namespace) ?? [], { prefix, after, limit }, at);
        resolve(found.map(([key, entry]) => ({ key, value: JSON.parse(entry.text) as Json })));
      });
    },
  };
}
