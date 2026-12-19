import { createRequire } from "node:module";
import { basename } from "node:path";

import { expect, test } from "vitest";

import { Quasit, QuasitApi } from "../src/index.js";
import manifest from "../package.json" with { type: "json" };

test("n8n can require the built classes by the names in the package manifest", () => {
  const require = createRequire(new URL("../package.json", import.meta.url));
  for (const path of [...manifest.n8n.credentials, ...manifest.n8n.nodes]) {
    const name = basename(path).split(".")[0];
    if (!name) throw new Error("Missing class name");
    const loaded: unknown = require("./" + path);
    expect(loaded).toHaveProperty(name, expect.any(Function));
  }
});

test("the masked credential and dependent selectors point at the registered methods", async () => {
  const api = new QuasitApi();
  const node = new Quasit();
  expect(api.properties.find(p => p.name === "token")?.typeOptions?.password).toBe(true);
  expect(node.description.credentials).toEqual([{ name: api.name, required: true, testedBy: "testConnection" }]);
  expect(node.methods.credentialTest.testConnection).toBeTypeOf("function");
  const fields = node.description.properties;
  expect(fields.map(p => [p.name, p.default, p.required, p.typeOptions?.loadOptionsDependsOn])).toEqual([
    ["worker", "", true, undefined],
    ["model", "", true, ["worker"]],
    ["reasoningEffort", "", undefined, ["worker", "model"]],
  ]);
  for (const field of fields) {
    expect(field.noDataExpression).toBe(true);
    expect(Object.keys(node.methods.loadOptions)).toContain(field.typeOptions?.loadOptionsMethod);
  }
  await expect(node.execute()).rejects.toThrow("discovery only");
});
