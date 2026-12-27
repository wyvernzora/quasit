import { expect, it } from "vitest";

import { inMemoryKeyValueStore, inMemoryLeaseStore } from "@quasit/core";

import { keyValueTools } from "../src/key-value-tools.js";
import { leaseTools } from "../src/lease-tools.js";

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
  if (readOnly) expect(tool?.readOnly).toBe(true);
});
