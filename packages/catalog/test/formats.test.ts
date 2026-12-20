import { expect, it } from "vitest";

import { filesystemCatalog } from "@quasit/catalog";
import type { TaskFormat } from "@quasit/core";

import { code, formats, metadata, workspace } from "./workspace.js";

const shell: TaskFormat = {
  file: "task.sh",
  keys: ["interpreter"],
  prepare: options => source => ({ version: 7, payload: { script: source, ...options } }),
};

async function shellWorkspace() {
  const { root, put } = await workspace();
  return { put, catalog: filesystemCatalog({ ...formats, shell }, root) };
}

it("loads a task for a driver the catalog has never heard of", async () => {
  const { catalog, put } = await shellWorkspace();
  await put("x/task.yaml", metadata.replace("typescript", "shell") + "interpreter: bash\n");
  await put("x/task.sh", "echo hi");
  const record = (await catalog.snapshot()).get("x");
  expect(record?.artifact).toEqual({ version: 7, payload: { script: "echo hi", interpreter: "bash" } });
  expect(record?.manifest.driver).toBe("shell");
  expect(record?.manifest).not.toHaveProperty("interpreter");
});

it("keeps a driver's own keys off other drivers' manifests", async () => {
  const { catalog, put } = await shellWorkspace();
  await put("x/task.yaml", metadata + "interpreter: bash\n");
  await put("x/task.ts", code);
  await expect(catalog.snapshot()).rejects.toThrow("Unknown field manifest/interpreter");
});

it("names every registered driver when a manifest asks for another", async () => {
  const { catalog, put } = await shellWorkspace();
  await put("x/task.yaml", metadata.replace("typescript", "python"));
  await put("x/task.ts", code);
  await expect(catalog.snapshot()).rejects.toThrow("Expected typescript or inference or shell at /driver");
});
