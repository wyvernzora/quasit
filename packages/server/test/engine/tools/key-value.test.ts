import { expect, test } from "vitest";

import { compileSchema, inMemoryKeyValueStore, type JsonObject, reportedError } from "@quasit/core";

import { keyValueTools } from "../../../src/engine/tools/key-value.js";

const long = (length: number) => "k".repeat(length);
const kv = { namespace: "notes" };

/** The tools over a store of their own, each called as the engine does: once its contract takes the input. */
function called() {
  const tools = new Map(keyValueTools(inMemoryKeyValueStore()).map(tool => [tool.contract.name, tool]));
  return async (name: string, given: JsonObject): Promise<unknown> => {
    const tool = tools.get("kv/" + name);
    if (!tool) {
      throw new Error("No tool " + name);
    }
    const input = { ...kv, ...given };
    return compileSchema(tool.contract.input)(input)
      ? tool.execute(input, { signal: new AbortController().signal } as never)
      : "refused";
  };
}

test.each<[string, JsonObject, JsonObject]>([
  ["set", { key: long(512), value: 1 }, { key: long(513), value: 1 }],
  ["set", { key: "\u{1f600}".repeat(512), value: 1 }, { key: "\u{1f600}".repeat(513), value: 1 }],
  ["set", { key: "k", value: 1, ttlSeconds: 1 }, { key: "k", value: 1, ttlSeconds: 0 }],
  ["set", { key: "k", value: 1, ttlSeconds: 31536000 }, { key: "k", value: 1, ttlSeconds: 31536001 }],
  ["set", { key: "k", value: null }, { key: "k" }],
  ["get", { key: "k" }, { key: "" }],
  ["get", { key: long(512) }, { key: long(513) }],
  ["delete", { key: long(512) }, { key: long(513) }],
  ["list", { prefix: long(512), after: long(512) }, { prefix: long(513) }],
  ["list", { prefix: "", after: "" }, { after: long(513) }],
  ["list", { limit: 1 }, { limit: 0 }],
  ["list", { limit: 1000 }, { limit: 1001 }],
  ["get", { key: "k", namespace: "0-a" }, { key: "k", namespace: "-notes" }],
  ["get", { key: "k", namespace: "a".repeat(64) }, { key: "k", namespace: "a".repeat(65) }],
  ["get", { key: "k", namespace: "a" }, { key: "k", namespace: "quasit/keys" }],
])("kv/%s takes what is within its bounds and refuses what is just past them", async (name, within, past) => {
  const call = called();
  expect(await call(name, within)).not.toBe("refused");
  expect(await call(name, past)).toBe("refused");
});

test("kv/set counts the bytes of a value in UTF-8, and does not quote one that is too large", async () => {
  const call = called();
  // Two bytes of quotes, and each "é" takes two bytes in UTF-8.
  for (const value of ["a".repeat(262142), "é".repeat(131071)]) {
    expect(await call("set", { key: "fits", value })).toEqual({});
  }
  for (const value of ["a".repeat(262143), "é".repeat(131072)]) {
    const error: unknown = await call("set", { key: "large", value }).catch((thrown: unknown) => thrown);
    expect(reportedError(error)).toBe("The value is too large: its JSON text may hold at most 262,144 bytes in UTF-8.");
  }
  expect(await call("get", { key: "large" })).toEqual({ found: false });
});

test.each<[string, JsonObject]>([
  ["get", { key: "a\u0000b" }],
  ["set", { key: "a\u0000b", value: 1 }],
  ["delete", { key: "a\u0000b" }],
  ["list", { prefix: "a\u0000" }],
  ["list", { after: "a\u0000" }],
])("kv/%s tells its caller of text that is not valid, and quotes none of it: %j", async (name, input) => {
  const error: unknown = await called()(name, input).catch((thrown: unknown) => thrown);
  expect(reportedError(error)).toBe(
    "A key, prefix or after is not valid text: it holds a NUL or an unpaired surrogate.",
  );
});

test("kv/get tells a saved null from nothing, and kv/list has a hundred entries on a page unless told otherwise", async () => {
  const call = called();
  await call("set", { key: "null", value: null });
  expect(await call("get", { key: "null" })).toEqual({ found: true, value: null });
  await call("delete", { key: "null" });
  expect(await call("get", { key: "null" })).toEqual({ found: false });
  const keys = Array.from({ length: 101 }, (_, index) => "k" + String(index).padStart(3, "0"));
  for (const key of keys) {
    await call("set", { key, value: key });
  }
  const first = (await call("list", {})) as { entries: unknown[]; next: string };
  expect([first.entries.length, first.next]).toEqual([100, "k099"]);
  expect(await call("list", { after: first.next })).toEqual({ entries: [{ key: "k100", value: "k100" }] });
});
