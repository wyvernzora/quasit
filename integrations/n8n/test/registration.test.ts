import { createRequire } from "node:module";
import { basename } from "node:path";
import { runInNewContext } from "node:vm";

import { expect, test } from "vitest";

import { Quasit, QuasitApi } from "../src/index.js";
import manifest from "../package.json" with { type: "json" };

test("constructs the built credential and node in a VM like the n8n loader", () => {
  const require = createRequire(new URL("../package.json", import.meta.url));
  function load(path: string): unknown {
    const name = basename(path).split(".")[0];
    if (!name) throw new Error("Missing class name");
    return runInNewContext("new (require(file)[name])()", { require, file: "./" + path, name });
  }
  expect(manifest.n8n.credentials.map(load)).toMatchObject([{ name: "quasitApi" }]);
  expect(manifest.n8n.nodes.map(load)).toMatchObject([{ description: { name: "quasit" } }]);
});

test("the masked credential and dependent selectors point at the registered methods", () => {
  const api = new QuasitApi();
  const node = new Quasit();
  expect(api.properties.find(p => p.name === "token")?.typeOptions?.password).toBe(true);
  expect(node.description.credentials).toEqual([{ name: api.name, required: true, testedBy: "testConnection" }]);
  expect(node.methods.credentialTest.testConnection).toBeTypeOf("function");
  const fields = node.description.properties.filter(field => field.typeOptions?.loadOptionsMethod);
  expect(fields.map(p => [p.name, p.default, p.required, p.typeOptions?.loadOptionsDependsOn])).toEqual([
    ["worker", "", true, undefined],
    ["model", "", true, ["worker"]],
    ["reasoningEffort", "", undefined, ["worker", "model"]],
  ]);
  for (const field of fields) {
    expect(field.noDataExpression).toBe(true);
    expect(Object.keys(node.methods.loadOptions)).toContain(field.typeOptions?.loadOptionsMethod);
  }
});

test("registers ACP-compatible prompt and timeout fields", () => {
  const fields = new Quasit().description.properties;
  expect(fields.find(p => p.name === "promptType")).toMatchObject({
    default: "define",
    options: [{ value: "auto" }, { value: "define" }],
  });
  expect(fields.find(p => p.name === "prompt")).toMatchObject({
    required: true,
    displayOptions: { show: { promptType: ["define"] } },
  });
  expect(fields.find(p => p.name === "options")).toMatchObject({
    options: [{ name: "timeoutSeconds", default: 120 }],
  });
});
