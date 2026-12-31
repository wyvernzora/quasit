import { expect, it } from "vitest";

import { inMemoryKeyValueStore, inMemoryLeaseStore } from "@quasit/core";

import { keyValueTools } from "../../../src/engine/tools/key-value.js";
import { leaseTools } from "../../../src/engine/tools/lease.js";
import { localTools } from "../../../src/engine/tools/local.js";

const own = [...keyValueTools(inMemoryKeyValueStore()), ...leaseTools(inMemoryLeaseStore())];

it.each([
  ["kv/get", true],
  ["kv/list", true],
  ["kv/set", false],
  ["kv/delete", false],
  ["lease/claim", false],
  ["lease/release", false],
])("%s declares readOnly: %s", (name, readOnly) => {
  const tool = own.find(({ contract }) => contract.name === name);
  expect(tool).toBeDefined();
  expect(tool && Object.hasOwn(tool, "readOnly")).toBe(readOnly);
  if (readOnly) {
    expect(tool?.readOnly).toBe(true);
  }
});

it("each is registered for durable runs by what it declares, and no other is", () => {
  const declared = own.map(({ contract, readOnly }) => [contract.name, readOnly ? "read" : "change"]);
  expect(Object.fromEntries(localTools)).toEqual(Object.fromEntries(declared));
});
