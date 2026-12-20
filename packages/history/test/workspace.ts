import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { onTestFinished } from "vitest";

import { filesystemRunStore } from "@quasit/history";

export async function workspace() {
  const root = await mkdtemp(join(tmpdir(), "quasit-history-"));
  onTestFinished(() => rm(root, { recursive: true, force: true }));
  return { root, history: join(root, "history"), store: filesystemRunStore(root) };
}
