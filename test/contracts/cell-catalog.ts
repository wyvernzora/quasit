import { expect, it } from "vitest";

import type { CellCatalog } from "@quasit/core";

interface Fixture {
  catalog: CellCatalog;
  name: string;
  /** Replace the named cell with changed metadata and implementation. */
  edit: () => Promise<void>;
}

export function cellCatalogContract(setup: () => Fixture | Promise<Fixture>) {
  it("pins immutable metadata and implementation together for the lifetime of a snapshot", async () => {
    const { catalog, name, edit } = await setup();
    const first = await catalog.snapshot();
    const cell = first.get(name);
    expect(cell?.manifest.name).toBe(name);
    expect(first.get("missing")).toBeUndefined();
    const saved = structuredClone(cell);
    expect(Object.isFrozen(cell?.manifest.input)).toBe(true);
    expect(Object.isFrozen(cell?.artifact.payload)).toBe(true);
    await edit();
    const replacement = (await catalog.snapshot()).get(name);
    expect(replacement?.manifest.name).toBe(name);
    expect(replacement?.revision).not.toBe(saved?.revision);
    expect(replacement?.manifest).not.toEqual(saved?.manifest);
    expect(replacement?.artifact).not.toEqual(saved?.artifact);
    expect(first.get(name)).toEqual(saved);
  });
}
