import { describe, expect, it } from "vitest";

import { filesystemCatalog } from "@quasit/catalog";
import type { JsonObject, TaskFormat } from "@quasit/core";

import { code, formats, metadata, workspace } from "../support/workspace.js";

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
  await put("x/task.yaml", metadata.replace("plain", "shell") + "interpreter: bash\n");
  await put("x/task.sh", "echo hi");
  const record = (await catalog.snapshot()).tasks.get("x");
  expect(record?.artifact).toEqual({ version: 7, payload: { script: "echo hi", interpreter: "bash" } });
  expect(record?.manifest.driver).toBe("shell");
  expect(record?.manifest).not.toHaveProperty("interpreter");
});

it("keeps a driver's own keys off other drivers' manifests", async () => {
  const { catalog, put } = await shellWorkspace();
  await put("x/task.yaml", metadata + "interpreter: bash\n");
  await put("x/task.txt", code);
  await expect(catalog.snapshot()).rejects.toThrow("Unknown field in manifest");
});

it("names every registered driver when a manifest asks for another", async () => {
  const { catalog, put } = await shellWorkspace();
  await put("x/task.yaml", metadata.replace("plain", "python"));
  await put("x/task.txt", code);
  await expect(catalog.snapshot()).rejects.toThrow("Expected plain or note or shell at /driver");
});

it("lets two formats read the same file name and prepares each task with its own driver's format", async () => {
  const { root, put } = await workspace();
  const shout: TaskFormat = { file: "task.md", prepare: () => source => ({ version: 1, payload: { loud: source } }) };
  const quiet: TaskFormat = { file: "task.md", prepare: () => source => ({ version: 2, payload: { soft: source } }) };
  const catalog = filesystemCatalog({ shout, quiet }, root);
  await put("a/task.yaml", metadata.replace("plain", "shout"));
  await put("a/task.md", "hi");
  await put("b/task.yaml", metadata.replace("plain", "quiet"));
  await put("b/task.md", "hi");
  const { tasks: snapshot } = await catalog.snapshot();
  expect(snapshot.get("a")?.artifact).toEqual({ version: 1, payload: { loud: "hi" } });
  expect(snapshot.get("b")?.artifact).toEqual({ version: 2, payload: { soft: "hi" } });
});

describe("a format whose keys are named like inherited properties", () => {
  const names = ["__proto__", "constructor", "toString", "tone"];
  async function received(manifest: string) {
    const { root, put } = await workspace();
    let options: JsonObject | undefined;
    const odd: TaskFormat = {
      file: "task.odd",
      keys: names,
      prepare: given => {
        options = given;
        return source => ({ version: 1, payload: { source } });
      },
    };
    await put("x/task.yaml", metadata.replace("plain", "odd") + manifest);
    await put("x/task.odd", "x");
    await filesystemCatalog({ odd }, root).snapshot();
    return options as Record<string, unknown>;
  }

  it("receives none of them when the manifest sets none", async () => {
    const options = await received("");
    expect(Reflect.ownKeys(options)).toEqual([]);
    expect(Object.getPrototypeOf(options)).toBeNull();
    for (const key of names) {
      expect(options[key]).toBeUndefined();
    }
  });

  it("receives a __proto__ value as an own property that leaves the prototype alone", async () => {
    const options = await received("__proto__: { undeclared: 1 }\ntone: dry\n");
    expect(Reflect.ownKeys(options).sort()).toEqual(["__proto__", "tone"]);
    expect(Object.getOwnPropertyDescriptor(options, "__proto__")?.value).toEqual({ undeclared: 1 });
    expect(options.tone).toBe("dry");
    expect(Object.getPrototypeOf(options)).toBeNull();
    expect(options.undeclared).toBeUndefined();
  });
});

it("finds task files by the formats it was given when it was made, not by later changes to them", async () => {
  const { root, put } = await workspace();
  const given: Record<string, TaskFormat> = { ...formats };
  const catalog = filesystemCatalog(given, root);
  given.shell = shell;
  await put("x/task.yaml", metadata);
  await put("x/task.txt", code);
  await put("x/task.sh", "echo hi");
  expect((await catalog.snapshot()).tasks.has("x")).toBe(true);
});

it("rejects with the copy's own error when an artifact cannot be copied", async () => {
  const { root, put } = await workspace();
  const live: TaskFormat = {
    file: "task.txt",
    prepare: () => () => ({ version: 1, payload: { run: () => 1 } as unknown as JsonObject }),
  };
  await put("x/task.yaml", metadata);
  await put("x/task.txt", code);
  const result = filesystemCatalog({ plain: live }, root).snapshot();
  await expect(result).rejects.toBeInstanceOf(DOMException);
  await expect(result).rejects.toMatchObject({ name: "DataCloneError" });
});
