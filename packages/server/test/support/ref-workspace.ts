import { join } from "node:path";

import { commit, init, scratch } from "../../../../test/git-fixture.js";

import { put } from "./server-workspace.js";

/** A repository at `<scratch>/repo` whose first commit on `main` holds `files`. */
export async function repository(files: Record<string, string>) {
  const root = join(await scratch(), "repo");
  init(root);
  await put(root, files);
  return { root, head: commit(root) };
}
