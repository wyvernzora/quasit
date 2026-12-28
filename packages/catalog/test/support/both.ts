import { mkdir, realpath, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { expect } from "vitest";

import { filesystemCatalog, gitCatalog, gitRepository } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { commit, init } from "../../../../test/git-fixture.js";

import { code, formats, metadata, workspace } from "./workspace.js";

export type Files = Record<string, string | Uint8Array>;

/** Write `files` at paths relative to `root`. */
export async function write(root: string, files: Files) {
  for (const [path, contents] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), contents);
  }
}

/** A working tree holding `files` under tasks/ and `outside` at its root, committed to a fresh repository. */
export async function committed(files: Files, outside: Files = {}) {
  const { root, put } = await workspace();
  init(root);
  for (const [path, contents] of Object.entries(files)) {
    await put(path, contents);
  }
  await write(root, { "README.md": "fixture", ...outside });
  const head = commit(root);
  return { root, put, head, repository: await gitRepository(root) };
}

/** A load's result, or its refusal with each of `prefixes` taken out. */
export async function settle(load: () => Promise<unknown>, prefixes: string[]) {
  try {
    return { tasks: await load() };
  } catch (error) {
    expect(error).toMatchObject({ code: codes.invalid });
    return { error: prefixes.reduce((text, prefix) => text.replaceAll(prefix, ""), String(error)) };
  }
}

/** Both sources' results for the same files, with each source's own path prefix taken out. */
export async function both(files: Files, outside: Files = {}) {
  const { root, head, repository } = await committed(files, outside);
  const real = await realpath(root);
  const disk = await settle(() => filesystemCatalog(formats, root).snapshot(), [real + "/", root + "/"]);
  const commit = await settle(
    async () => (await gitCatalog(formats, repository, head)).snapshot(),
    [head.slice(0, 12) + ":"],
  );
  return { disk, commit, head };
}

export const task = { "task.yaml": metadata, "task.txt": code };
export const at = (directory: string, files: Files) =>
  Object.fromEntries(Object.entries(files).map(([file, contents]) => [directory + "/" + file, contents]));
