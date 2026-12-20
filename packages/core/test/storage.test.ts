import { describe, expect, it } from "vitest";

import { inMemoryCatalog, inMemoryRunStore } from "@quasit/core";

import { cellCatalogContract } from "../../../test/contracts/cell-catalog.js";
import { runStoreContract } from "../../../test/contracts/run-store.js";

function cell(revision: string) {
  return {
    revision,
    manifest: {
      name: "example",
      description: revision,
      runtime: "test",
      input: { type: "object" },
      output: { type: "object" },
    },
    artifact: { version: 1, payload: { instructions: revision } },
  };
}

describe("inMemoryCatalog", () => {
  cellCatalogContract(() => {
    const initial = cell("first");
    const cells = [initial];
    return {
      catalog: inMemoryCatalog(cells),
      name: initial.manifest.name,
      edit() {
        initial.manifest.input.type = "string";
        initial.artifact.payload.instructions = "changed";
        cells[0] = cell("second");
        return Promise.resolve();
      },
    };
  });

  it("rejects duplicate names", async () => {
    await expect(inMemoryCatalog([cell("one"), cell("two")]).snapshot()).rejects.toThrow("Duplicate cell");
  });
});

describe("inMemoryRunStore", () => {
  runStoreContract(inMemoryRunStore);
});
