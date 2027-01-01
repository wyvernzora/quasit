import { createHash } from "node:crypto";

import { expect, it } from "vitest";

import { maxModuleBytes } from "@quasit/driver-typescript";

import type { Digest } from "../../../src/saved/identity/ids.js";
import { decodeProduct, encodeProduct, maxProductBytes } from "../../../src/saved/prepare/product.js";
import { parsedContract } from "../../support/saved/contract.js";

const made = {
  driver: "inference",
  abi: "inference-2",
  contract: { ...parsedContract, limits: { maxTokens: 0 } },
  options: { model: "test/model" },
  artifact: { version: 1, payload: { instructions: "Größe 🦊", model: "test/model" } },
} as const;

/** The contract as it is written. */
const { description, input, output, limits } = made.contract;
const said: readonly unknown[] = [description, input, output, limits];
const saidText = JSON.stringify(said).slice(1, -1);

const encode = () => encodeProduct(made, maxProductBytes);
const digestOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex") as Digest;
const unreadable = "A saved product cannot be read";

it("a stored product reads back frozen throughout", () => {
  const { bytes, digest } = encode();
  const product = decodeProduct(bytes, { ...made, digest });
  expect(product).toStrictEqual({ ...made, digest });
  for (const part of [product, product.options, product.artifact, product.artifact.payload]) {
    expect(Object.isFrozen(part)).toBe(true);
  }
  expect(() => Object.assign(product.artifact.payload, { instructions: "Other" })).toThrow(TypeError);
  expect(() => Object.assign(product.options, { model: "test/other" })).toThrow(TypeError);
});

const wide = (bytes: number) => ({ type: "object", title: "x".repeat(bytes - '{"type":"object","title":""}'.length) });
let deep: unknown = 0;
for (let level = 0; level < 2000; level += 1) {
  deep = [deep];
}

it.each<[string, readonly unknown[]]>([
  ["a blank description", said.with(0, " ")],
  ["a schema over its bound", said.with(1, wide(32_769))],
  ["an unknown limit", said.with(3, { secret: 1 })],
])("bytes with their own digest are not read as a product when their contract has %s", (_, contract) => {
  const read = (parts: readonly unknown[]) => {
    const tuple = ["quasit saved product", 2, "inference-2", "inference", ...parts];
    const bytes = Buffer.from(JSON.stringify([...tuple, made.options, 1, made.artifact.payload]));
    return decodeProduct(bytes, { ...made, digest: digestOf(bytes) });
  };
  expect(read(said.with(1, wide(32_768))).contract.input).toEqual(wide(32_768));
  expect(() => read(contract)).toThrow(unreadable);
});

it("stored bytes that were changed are not read, whatever they say", () => {
  const { bytes, digest } = encode();
  const altered = Buffer.from(Buffer.from(bytes).toString().replaceAll("test/model", "test/mocel"));
  expect(decodeProduct(altered, { ...made, digest: digestOf(altered) }).options).toEqual({ model: "test/mocel" });
  expect(() => decodeProduct(altered, { ...made, digest })).toThrow(unreadable);
});

it.each<[string, unknown[]]>([
  [
    "another version",
    ["quasit saved product", 3, "inference-2", "inference", ...said, made.options, 1, made.artifact.payload],
  ],
  [
    "another ABI",
    ["quasit saved product", 2, "inference-3", "inference", ...said, made.options, 1, made.artifact.payload],
  ],
  ["another driver", ["quasit saved product", 2, "inference-2", "typescript", ...said, {}, 1, { source: "x" }]],
  ["no payload", ["quasit saved product", 2, "inference-2", "inference", ...said, made.options, 1]],
])("bytes with their own digest are not read as a product when they hold %s", (_, tuple) => {
  const bytes = Buffer.from(JSON.stringify(tuple));
  expect(() => decodeProduct(bytes, { ...made, digest: digestOf(bytes) })).toThrow(unreadable);
});

function readModule(options: unknown, source: string) {
  const bytes = Buffer.from(
    JSON.stringify(["quasit saved product", 2, "typescript-2", "typescript", ...said, options, 1, { source }]),
  );
  return decodeProduct(bytes, { driver: "typescript", abi: "typescript-2", digest: digestOf(bytes) });
}

it("a module is read up to the last byte that the sandbox runs", () => {
  const module = "x".repeat(maxModuleBytes);
  expect(readModule({}, module).artifact.payload).toEqual({ source: module });
  expect(() => readModule({}, module + "x")).toThrow(unreadable);
});

it.each([
  ["a name twice", '{"source":"x","source":"y"}'],
  ["white space", '{"source": "y"}'],
])("bytes that spell a product in another way are not read: %s", (_, payload) => {
  const read = (text: string) => {
    const bytes = Buffer.from(`["quasit saved product",2,"typescript-2","typescript",${saidText},{},1,${text}]`);
    return decodeProduct(bytes, { driver: "typescript", abi: "typescript-2", digest: digestOf(bytes) });
  };
  expect(read('{"source":"y"}').artifact.payload).toEqual({ source: "y" });
  expect(() => read(payload)).toThrow(unreadable);
});
