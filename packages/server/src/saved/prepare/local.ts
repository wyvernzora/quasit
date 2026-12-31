import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import type { Artifact, JsonObject, TaskFormat } from "@quasit/core";

import { encodeJson } from "../../durable/encode-json.js";
import type { Digest } from "../identity/ids.js";

import { type AuthoredField, type Diagnostic, diagnosticOf } from "./diagnostic.js";

/** The most bytes that the text of what is digested may have. */
const maxTextBytes = 16 * 1024 * 1024;

/** Change it whenever the form of what `productDigest` digests changes. */
const productVersion = 1;

/** What one version of a task says for itself. Its name and what it calls are not among it. */
export interface LocalFields {
  readonly driver: "typescript" | "inference";
  readonly source: string;
  /** The driver's own settings, already checked to be JSON. */
  readonly options: JsonObject;
  /** The executable format, and with it the loader that can open it. */
  readonly abi: string;
}

export interface Product extends Omit<LocalFields, "source"> {
  readonly artifact: Artifact;
  readonly digest: Digest;
}

/** An executable product, or what the author has to correct before there is one. */
export type Preparation =
  | { readonly state: "prepared"; readonly product: Product }
  | { readonly state: "refused"; readonly diagnostic: Diagnostic };

function productDigest({ abi, driver, options, artifact }: Omit<Product, "digest">) {
  const identity = ["quasit saved product", productVersion, abi, driver, options, artifact.version, artifact.payload];
  const text = encodeJson(identity, maxTextBytes);
  // JSON text silently leaves out or replaces what it has no form for, such as `undefined` and `NaN`.
  if (!isDeepStrictEqual(JSON.parse(text), identity)) {
    throw new TypeError("The executable product is not JSON data");
  }
  return createHash("sha256").update(text).digest("hex") as Digest;
}

function productOf({ abi, driver, options }: LocalFields, { version, payload }: Artifact): Product {
  // A parsed manifest gives options without a prototype. The copy has plain objects, and a later change of the fields
  // does not reach it.
  const executable = structuredClone({ abi, driver, options, artifact: { version, payload } });
  return { ...executable, digest: productDigest(executable) };
}

/**
 * What `format` makes of the fields. A mistake of the author is answered as a diagnostic, the same each time. Whatever
 * else goes wrong is thrown as it is, since it says nothing of the version and must not be kept as its result.
 */
export function prepareLocal(fields: LocalFields, format: TaskFormat): Preparation {
  let field: AuthoredField = "options";
  let artifact;
  try {
    const compile = format.prepare(fields.options);
    field = "source";
    artifact = compile(fields.source);
  } catch (error) {
    const diagnostic = diagnosticOf(field, error);
    if (!diagnostic) {
      throw error;
    }
    return { state: "refused", diagnostic };
  }
  return { state: "prepared", product: productOf(fields, artifact) };
}
