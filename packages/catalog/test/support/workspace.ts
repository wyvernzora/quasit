import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { onTestFinished } from "vitest";

import { filesystemCatalog } from "@quasit/catalog";
import type { TaskFormat } from "@quasit/core";

// A format the catalog has never heard of: the file's text becomes the payload unchanged.
const plainTask: TaskFormat = {
  file: "task.txt",
  prepare: () => source => ({ version: 1, payload: { source } }),
};

/** A second made-up format, with its own file and one extra manifest key, for cases that need two. */
const noteTask: TaskFormat = {
  file: "task.note",
  keys: ["tone"],
  prepare: options => source => ({ version: 1, payload: { text: source, ...options } }),
};

export const metadata = `description: Route a ticket
driver: plain
input: { type: object }
output: { type: object }
`;
export const note = metadata.replace("plain", "note");
export const formats = { plain: plainTask, note: noteTask };
export const code = "export default (input: object) => input";

export async function workspace() {
  const root = await mkdtemp(join(tmpdir(), "quasit-catalog-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const tasks = join(root, "tasks");
  /** Write a file at `path` under tasks/, or under workflows/ when `under` says so. */
  async function put(path: string, contents: string | Uint8Array, under = "tasks") {
    const target = join(root, under, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
  return { root, tasks, put, catalog: filesystemCatalog(formats, root) };
}
