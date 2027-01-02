import { expect, it } from "vitest";

import { localTools } from "../../../src/engine/tools/local.js";
import { privateTools } from "../../../src/engine/tools/private/state.js";

const own = [
  ["kv/get", true, "read"],
  ["kv/list", true, "read"],
  ["kv/set", false, "change"],
  ["kv/delete", false, "change"],
  ["lease/claim", false, "change"],
  ["lease/release", false, "change"],
  ["wait/until", true, "wait"],
  ["wait/for", true, "wait"],
  ["approval/request", false, "wait"],
] as const;

it.each(own)("%s declares readOnly: %s", (name, readOnly) => {
  const tool = privateTools.get(name);
  expect(tool).toBeDefined();
  expect(tool && Object.hasOwn(tool, "readOnly")).toBe(readOnly);
  if (readOnly) {
    expect(tool?.readOnly).toBe(true);
  }
});

it("each is registered for durable runs by what it does, and no other is", () => {
  const effects = own.map(([name, , effect]) => [name, effect]);
  expect(Object.fromEntries(localTools)).toEqual(Object.fromEntries(effects));
});
