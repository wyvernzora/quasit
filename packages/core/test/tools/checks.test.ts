import { expect, test } from "vitest";

import { codes, compileContract, type HostTool, type JsonObject, namespace, sourceTools } from "@quasit/core";

function tool(name: string, input: JsonObject = { type: "object" }, schemaTier?: "foreign"): HostTool {
  return {
    contract: { name, description: name, input, output: { type: "object" } },
    ...(schemaTier && { schemaTier }),
    execute: () => Promise.resolve({}),
  };
}

test("sourceTools keeps a source's tools by name and refuses a list a run would refuse", () => {
  expect([...sourceTools("wiki", [tool("wiki/search"), tool("wiki/a/b")]).keys()]).toEqual(["wiki/search", "wiki/a/b"]);
  for (const listed of [
    [tool("wiki/search"), tool("other/search")],
    [tool("wiki/search"), tool("wiki/")],
    [tool("wiki")],
    [tool("wiki/search"), tool("wiki/search")],
    [tool("")],
    [{ ...tool("wiki/search"), execute: undefined } as unknown as HostTool],
  ]) {
    expect(() => sourceTools("wiki", listed)).toThrow(expect.objectContaining({ code: codes.invalid }));
  }
});

test("compileContract compiles by the tool's tier and throws when a schema does not compile", () => {
  // A reference compiles in the foreign tier and not in the strict subset.
  const referring = { type: "object", $defs: { id: { type: "integer" } }, properties: { id: { $ref: "#/$defs/id" } } };
  const { input, output } = compileContract(tool("wiki/get", referring, "foreign"));
  expect([input({ id: 1 }), input({ id: "x" }), output({})]).toEqual([true, false, true]);
  expect(() => compileContract(tool("wiki/get", referring))).toThrow(expect.objectContaining({ code: codes.invalid }));
  expect(() => compileContract(tool("wiki/get", { type: "nope" }, "foreign"))).toThrow(
    expect.objectContaining({ code: codes.invalid }),
  );
  expect(() => compileContract(tool("wiki/get", { type: "object", $schema: "urn:unsupported" }, "foreign"))).toThrow(
    expect.objectContaining({ code: codes.invalid }),
  );
});

test("namespace is the part of a name before its first slash, when a segment follows", () => {
  expect(["kv/get", "a/b/c", "kv", "kv/", "/get", ""].map(namespace)).toEqual([
    "kv",
    "a",
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
});
