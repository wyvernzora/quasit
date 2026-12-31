import { createHash } from "node:crypto";

import type { Json, ToolBinding } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";
import type { Link, LinkedBinding } from "../link/target.js";

import type { Digest } from "./ids.js";

/** The most bytes that the text of what is digested may have. */
const maxTextBytes = 16 * 1024 * 1024;

/** Change it whenever the form of what `authoredDigest` digests changes. */
const authoredVersion = 1;

/** Change it whenever the same links are projected differently, or the form of what `executionDigest` digests changes. */
const linkerVersion = 1;

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex") as Digest;

const digestOf = (value: Json) => sha256(encodeJson(value, maxTextBytes));

function linkIdentity({ spelling, target }: Link): Json {
  switch (target.kind) {
    case "unresolved":
      return [spelling, target.kind];
    case "connection":
      return [spelling, target.kind, target.id, target.tool];
    default:
      return [spelling, target.kind, target.id];
  }
}

/** What an author decided: the exact bytes of each part, in order, and what each alias leads to, in order. */
export function authoredDigest(parts: readonly Uint8Array[], tools: readonly LinkedBinding[]) {
  const links = tools.map(({ alias, link }): Json => [alias, linkIdentity(link)]);
  return digestOf(["quasit saved authored", authoredVersion, parts.map(sha256), links]);
}

export interface Executed {
  readonly authored: Digest;
  readonly product: Digest;
  /** The task's own name in the set. */
  readonly name: string;
  readonly bindings: readonly ToolBinding[];
}

function bindingIdentity({ alias, target, revision, expected, with: pins }: ToolBinding): Json {
  return [alias, target, revision ?? null, expected ? [expected.input, expected.output] : null, pins ?? null];
}

/** What one task executes under the names of one set. It says nothing of what the tasks it calls contain. */
export function executionDigest({ authored, product, name, bindings }: Executed) {
  return digestOf(["quasit saved execution", linkerVersion, authored, product, name, bindings.map(bindingIdentity)]);
}
