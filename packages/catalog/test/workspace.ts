import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { onTestFinished } from "vitest";

import { filesystemCatalog } from "@quasit/catalog";

export const metadata = `description: Route a ticket
runtime: typescript
input: { type: object }
output: { type: object }
`;
export const inference = metadata.replace("typescript", "inference") + "model: test/classifier\n";
export const code = "export default (input: object) => input";

export async function workspace() {
  const root = await mkdtemp(join(tmpdir(), "quasit-catalog-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const cells = join(root, "cells");
  async function put(path: string, contents: string | Uint8Array) {
    const target = join(cells, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
  return { root, cells, put, catalog: filesystemCatalog(root) };
}
