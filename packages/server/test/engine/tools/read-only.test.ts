import { expect, it } from "vitest";

import { inMemoryKeyValueStore, inMemoryLeaseStore } from "@quasit/core";

import { keyValueTools } from "../../../src/engine/tools/key-value.js";
import { leaseTools } from "../../../src/engine/tools/lease.js";
import { writingTools } from "../../../src/engine/tools/writers.js";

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

it("the tools that write are these four, which are those that do not declare that they only read", () => {
  expect([...writingTools].sort()).toEqual(["kv/delete", "kv/set", "lease/claim", "lease/release"]);
  const writers = own.filter(({ readOnly }) => !readOnly).map(({ contract }) => contract.name);
  expect([...writingTools].sort()).toEqual(writers.sort());
});
