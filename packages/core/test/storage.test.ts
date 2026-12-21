import { describe, expect, it } from "vitest";

import { inMemoryCatalog, inMemoryRunStore, inMemoryTriggerStore } from "@quasit/core";

import { taskCatalogContract } from "../../../test/contracts/task-catalog.js";
import { runStoreContract } from "../../../test/contracts/run-store.js";
import { triggerStoreContract } from "../../../test/contracts/trigger-store.js";

function task(revision: string) {
  return {
    revision,
    manifest: {
      name: "example",
      description: revision,
      driver: "test",
      input: { type: "object" },
      output: { type: "object" },
    },
    artifact: { version: 1, payload: { instructions: revision } },
  };
}

describe("inMemoryCatalog", () => {
  taskCatalogContract(() => {
    const initial = task("first");
    const tasks = [initial];
    return {
      catalog: inMemoryCatalog(tasks),
      name: initial.manifest.name,
      edit() {
        initial.manifest.input.type = "string";
        initial.artifact.payload.instructions = "changed";
        tasks[0] = task("second");
        return Promise.resolve();
      },
    };
  });

  it("rejects duplicate names", async () => {
    await expect(inMemoryCatalog([task("one"), task("two")]).snapshot()).rejects.toThrow("Duplicate task");
  });
});

describe("inMemoryRunStore", () => {
  runStoreContract(inMemoryRunStore);
});

describe("inMemoryTriggerStore", () => {
  triggerStoreContract(inMemoryTriggerStore);
});
