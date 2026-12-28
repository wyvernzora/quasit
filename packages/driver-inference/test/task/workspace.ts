import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { onTestFinished } from "vitest";

import { filesystemCatalog } from "@quasit/catalog";
import { inferenceTask } from "@quasit/driver-inference";

export const metadata = `description: Route a ticket
driver: inference
input: { type: object }
output: { type: object }
`;
export const inference = metadata + "model: test/classifier\n";
export const formats = { inference: inferenceTask };

export async function workspace() {
  const root = await mkdtemp(join(tmpdir(), "quasit-catalog-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  const tasks = join(root, "tasks");
  async function put(path: string, contents: string | Uint8Array) {
    const target = join(tasks, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, contents);
  }
  return { root, tasks, put, catalog: filesystemCatalog(formats, root) };
}
