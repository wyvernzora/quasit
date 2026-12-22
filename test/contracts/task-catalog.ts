import { expect, it } from "vitest";

import type { TaskCatalog } from "@quasit/core";

interface Fixture {
  catalog: TaskCatalog;
  name: string;
  /** Replace the named task with changed metadata and implementation. */
  edit: () => Promise<void>;
}

export function taskCatalogContract(setup: () => Fixture | Promise<Fixture>) {
  it("pins immutable metadata and implementation together for the lifetime of a snapshot", async () => {
    const { catalog, name, edit } = await setup();
    const { tasks: first } = await catalog.snapshot();
    const task = first.get(name);
    expect(task?.manifest.name).toBe(name);
    expect(first.get("missing")).toBeUndefined();
    const saved = structuredClone(task);
    expect(Object.isFrozen(task?.manifest.input)).toBe(true);
    expect(Object.isFrozen(task?.artifact.payload)).toBe(true);
    await edit();
    const replacement = (await catalog.snapshot()).tasks.get(name);
    expect(replacement?.manifest.name).toBe(name);
    expect(replacement?.revision).not.toBe(saved?.revision);
    expect(replacement?.manifest).not.toEqual(saved?.manifest);
    expect(replacement?.artifact).not.toEqual(saved?.artifact);
    expect(first.get(name)).toEqual(saved);
  });
}
