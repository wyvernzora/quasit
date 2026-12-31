import { createHash } from "node:crypto";

import { expect, it, onTestFinished, vi } from "vitest";

import { maxModuleBytes } from "@quasit/driver-typescript";

import type { Digest } from "../../../src/saved/identity/ids.js";
import { decodeProduct, encodeProduct, maxProductBytes } from "../../../src/saved/prepare/product.js";

const made = {
  driver: "inference",
  abi: "inference-1",
  options: { model: "test/model" },
  artifact: { version: 1, payload: { instructions: "Größe 🦊", model: "test/model" } },
} as const;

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

it("stored bytes that were changed are not read, whatever they say", () => {
  const { bytes, digest } = encode();
  const altered = Buffer.from(Buffer.from(bytes).toString().replaceAll("test/model", "test/mocel"));
  expect(decodeProduct(altered, { ...made, digest: digestOf(altered) }).options).toEqual({ model: "test/mocel" });
  expect(() => decodeProduct(altered, { ...made, digest })).toThrow(unreadable);
});

it.each<[string, unknown[]]>([
  ["another form", ["quasit saved task", 1, "inference-1", "inference", made.options, 1, made.artifact.payload]],
  ["another version", ["quasit saved product", 2, "inference-1", "inference", made.options, 1, made.artifact.payload]],
  ["another ABI", ["quasit saved product", 1, "inference-2", "inference", made.options, 1, made.artifact.payload]],
  ["another driver", ["quasit saved product", 1, "inference-1", "typescript", {}, 1, { source: "x" }]],
  ["another artifact", ["quasit saved product", 1, "inference-1", "inference", made.options, 2, made.artifact.payload]],
  [
    "other settings",
    ["quasit saved product", 1, "inference-1", "inference", { model: "a/b" }, 1, made.artifact.payload],
  ],
  ["no payload", ["quasit saved product", 1, "inference-1", "inference", made.options, 1]],
  ["more", ["quasit saved product", 1, "inference-1", "inference", made.options, 1, made.artifact.payload, 0]],
])("bytes with their own digest are not read as a product when they hold %s", (_, tuple) => {
  const bytes = Buffer.from(JSON.stringify(tuple));
  expect(() => decodeProduct(bytes, { ...made, digest: digestOf(bytes) })).toThrow(unreadable);
});

function readModule(options: unknown, source: string) {
  const bytes = Buffer.from(
    JSON.stringify(["quasit saved product", 1, "typescript-1", "typescript", options, 1, { source }]),
  );
  return decodeProduct(bytes, { driver: "typescript", abi: "typescript-1", digest: digestOf(bytes) });
}

it.each([[[]], [false], [0], [""]])("options that are no object are not read: %j", options => {
  expect(readModule({}, "x").options).toEqual({});
  expect(() => readModule(options, "x")).toThrow(unreadable);
});

it("a module is read up to the last byte that the sandbox runs", () => {
  const module = "x".repeat(maxModuleBytes);
  expect(readModule({}, module).artifact.payload).toEqual({ source: module });
  expect(() => readModule({}, module + "x")).toThrow(unreadable);
});

it.each([
  ["a name twice", '{"source":"x","source":"y"}'],
  ["white space", '{"source": "y"}'],
  ["another spelling of a character", '{"source":"\\u0079"}'],
])("bytes that spell a product in another way are not read: %s", (_, payload) => {
  const read = (text: string) => {
    const bytes = Buffer.from(`["quasit saved product",1,"typescript-1","typescript",{},1,${text}]`);
    return decodeProduct(bytes, { driver: "typescript", abi: "typescript-1", digest: digestOf(bytes) });
  };
  expect(read('{"source":"y"}').artifact.payload).toEqual({ source: "y" });
  expect(() => read(payload)).toThrow(unreadable);
});

it("bytes that are no product are refused before any value in them is visited", () => {
  const bytes = Buffer.from(`["quasit saved product",1,"typescript-1","typescript",{},1,{"source":"y"},[0,0,0]]`);
  const freeze = vi.spyOn(Object, "freeze");
  onTestFinished(() => {
    freeze.mockRestore();
  });
  expect(() => decodeProduct(bytes, { driver: "typescript", abi: "typescript-1", digest: digestOf(bytes) })).toThrow(
    unreadable,
  );
  expect(freeze).not.toHaveBeenCalled();
});

it("a payload that is a list is no artifact, and none of its items is looked at", () => {
  const items = new Proxy<unknown[]>([], {
    ownKeys: () => {
      throw new Error("The items were listed");
    },
  });
  const listed = { ...made, artifact: { version: 1, payload: items as never } };
  expect(() => encodeProduct(listed, maxProductBytes)).toThrow("The task format made no artifact of its driver");
});
