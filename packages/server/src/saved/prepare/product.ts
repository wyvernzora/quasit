import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import {
  type Artifact,
  codes,
  type Json,
  type JsonObject,
  QuasitError,
  type TaskLimits,
  TaskRefusal,
} from "@quasit/core";
import { maxModuleBytes } from "@quasit/driver-typescript";

import { encodeJson } from "../../durable/encode-json.js";
import { asksUnchecked } from "../../durable/models/unchecked.js";
import { RecordRefusal, refusalCodes } from "../../durable/refusal.js";
import type { TaskText } from "../commands/request.js";
import type { Digest } from "../identity/ids.js";
import { freeze } from "../input/freeze.js";

import { isContract, orderedLimits, type TaskContract } from "./contract.js";

type Driver = TaskText["driver"];

/**
 * What this server prepares a task of each driver for. Change the one of a driver whenever its compiler, its loader,
 * what it refuses, the form of its artifact or that of a contract changes so that a stored result no longer stands for
 * what would be made now.
 */
export const preparationAbis: Readonly<Record<Driver, string>> = {
  typescript: "typescript-2",
  inference: "inference-3",
};

/** The most bytes that a stored product may have. */
export const maxProductBytes = 16 * 1024 * 1024;

const productForm = "quasit saved product";

/** Change it whenever the form of what `encodeProduct` writes changes. */
const productVersion = 2;

/** What a stored product was made for, as whoever reads it expects it. */
export interface ProductIdentity {
  readonly driver: Driver;
  /** The executable format, and with it the loader that can open it. */
  readonly abi: string;
  /** Of the product's bytes. */
  readonly digest: Digest;
}

export interface Product extends ProductIdentity {
  readonly contract: TaskContract;
  /** The driver's own settings. */
  readonly options: JsonObject;
  readonly artifact: Artifact;
}

/** A product as it is stored: the UTF-8 of its JSON text, in a buffer of its own. */
export interface ProductBytes {
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly digest: Digest;
}

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex") as Digest;

const isText = (value: Json | undefined) => typeof value === "string" && value.trim() !== "";

/** For each driver, the text in its payload and whether these can be its settings. */
const shapes = {
  typescript: { text: "source", takes: (options: JsonObject) => Object.keys(options).length === 0 },
  inference: {
    text: "instructions",
    takes: ({ model, reasoningEffort, ...rest }: JsonObject) =>
      isText(model) && (reasoningEffort === undefined || isText(reasoningEffort)) && Object.keys(rest).length === 0,
  },
};

const isSettings = (options: Json) => typeof options === "object" && options !== null && !Array.isArray(options);

/** An artifact is its text beside the settings, and nothing else. */
function isExecutable({ driver, options, artifact }: Pick<Product, "driver" | "options" | "artifact">) {
  // Before anything copies their members: an array has one for each of its items.
  if (!isSettings(options) || !isSettings(artifact.payload)) {
    return false;
  }
  const { text, takes } = shapes[driver];
  const { [text]: code, ...settings } = artifact.payload;
  return artifact.version === 1 && takes(options) && isText(code) && isDeepStrictEqual(settings, { ...options });
}

/** The sandbox would end every run of a longer module. */
function isLongModule({ driver, artifact }: Pick<Product, "driver" | "artifact">) {
  const { source } = artifact.payload;
  return driver === "typescript" && typeof source === "string" && Buffer.byteLength(source) > maxModuleBytes;
}

function refuseUnrunnable(product: Pick<Product, "driver" | "options" | "artifact">) {
  if (isLongModule(product)) {
    throw new TaskRefusal("This compiles to more than a run accepts", { field: "source", reason: "module_too_large" });
  }
  if (asksUnchecked(product.driver, product.options)) {
    const problem = { field: "options", reason: "model_unsupported", pointer: "/model" } as const;
    throw new TaskRefusal("No run can ask a model of Amazon Bedrock", problem);
  }
}

/**
 * The JSON text of `[form, version, abi, driver, description, input schema, output schema, limits, options, artifact
 * version, payload]`. Throws a `TaskRefusal` where the source comes to more than `maxBytes`, to a module that no run
 * accepts, or where no run could ask its model.
 */
export function encodeProduct(product: Omit<Product, "digest">, maxBytes: number): ProductBytes {
  // Asked first, so that an author is not blamed for the size of what a faulty format made.
  if (!isContract(product.contract)) {
    throw new TypeError("A task is prepared without a contract");
  }
  if (!isExecutable(product)) {
    throw new TypeError("The task format made no artifact of its driver");
  }
  refuseUnrunnable(product);
  const { abi, driver, contract, options, artifact } = product;
  const { description, input, output } = contract;
  const said = [description, input, output, orderedLimits(contract.limits) as JsonObject];
  const identity = [productForm, productVersion, abi, driver, ...said, options, artifact.version, artifact.payload];
  try {
    const bytes = new Uint8Array(Buffer.from(encodeJson(identity, maxBytes)));
    return { bytes, digest: sha256(bytes) };
  } catch (error) {
    if (error instanceof RecordRefusal && error.code === refusalCodes.tooLarge) {
      throw new TaskRefusal("This comes to more than a task may have", {
        field: "source",
        reason: "product_too_large",
      });
    }
    throw error;
  }
}

type Parsed = readonly [
  form: string,
  version: number,
  abi: string,
  driver: Driver,
  description: string,
  input: JsonObject,
  output: JsonObject,
  limits: Partial<TaskLimits>,
  options: JsonObject,
  artifactVersion: number,
  payload: JsonObject,
];

function readProduct(bytes: Uint8Array, { abi, driver, digest }: ProductIdentity): Product | undefined {
  if (bytes.length > maxProductBytes || sha256(bytes) !== digest) {
    return undefined;
  }
  const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  const [, , , , description, input, output, limits, options, version, payload] = JSON.parse(text) as Parsed;
  const contract = { description, input, output, limits };
  const product = { abi, driver, contract, options, artifact: { version, payload }, digest };
  // The one check of all that the bytes say, since they can say it in no other way.
  const written = encodeProduct(product, maxProductBytes);
  if (Buffer.compare(written.bytes, bytes) !== 0) {
    return undefined;
  }
  // Frozen only now: bytes that are no product can hold millions of values.
  return freeze(product);
}

/**
 * The product that `encodeProduct` wrote, frozen throughout. Throws for bytes with another digest, and for any that are
 * not, byte for byte, what it writes for this driver and ABI. Nothing of the bytes is told, so there is no cause.
 */
export function decodeProduct(bytes: Uint8Array, expected: ProductIdentity): Product {
  let product;
  try {
    product = readProduct(bytes, expected);
  } catch {
    product = undefined;
  }
  if (!product) {
    throw new QuasitError(codes.internal, "A saved product cannot be read");
  }
  return product;
}
