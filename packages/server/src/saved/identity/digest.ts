import { createHash } from "node:crypto";

import type { Json, ToolBinding } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";
import type { SubjectTask } from "../check/subject.js";
import { type LinkedBinding, targetTuple } from "../link/target.js";
import { sortedById } from "../save/membership.js";

import type { Digest } from "./ids.js";

/** The most bytes that the text of what is digested may have. */
const maxTextBytes = 16 * 1024 * 1024;

/** Change it whenever the form of what `authoredDigest` digests changes. */
const authoredVersion = 2;

/** Change it whenever the same links are projected differently, or the form of what `executionDigest` digests changes. */
const linkerVersion = 1;

/**
 * Of the form of what `productsDigest` digests. Accepted checks are stored by that digest for good and without this
 * number, so with another one each of them would count as damage.
 */
const productsVersion = 1;

const sha256 = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex") as Digest;

const digestOf = (value: Json) => sha256(encodeJson(value, maxTextBytes));

/** What an author decided: the exact bytes of each part, in order, and what each alias leads to, in order. */
export function authoredDigest(parts: readonly Uint8Array[], tools: readonly LinkedBinding[]) {
  const links = tools.map(({ alias, link }): Json => [alias, [link.spelling, ...targetTuple(link.target)]]);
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

/** A task of a check, and what its version was prepared to for one ABI of its driver. */
type PreparedTask = Pick<SubjectTask, "id" | "version" | "digest" | "driver" | "abi" | "product">;

/** What all tasks of a check were prepared to. Their names are no part of it, and neither is the order they come in. */
export function productsDigest(tasks: readonly PreparedTask[]) {
  const rows = sortedById(tasks).map(({ id, version, digest, driver, abi, product }): Json => [
    ...[id, version, digest, driver, abi, product],
  ]);
  return digestOf(["quasit saved products", productsVersion, rows]);
}
