import { stat } from "node:fs/promises";
import { join, resolve as absolute } from "node:path";

import { codes, QuasitError } from "@quasit/core";

const isDirectory = (path: string) =>
  stat(path).then(
    entry => entry.isDirectory(),
    () => undefined,
  );

/** Find the git directory of the repository at `path`, which may be bare. Its working tree is never read. */
export async function locate(path: string) {
  const root = absolute(path);
  const dotGit = join(root, ".git");
  const linked = await isDirectory(dotGit);
  if (linked) {
    return dotGit;
  }
  if (linked === false) {
    throw new QuasitError(codes.invalid, dotGit + " is a file, not a directory; give the repository's root instead");
  }
  if ((await isDirectory(join(root, "objects"))) && (await isDirectory(join(root, "HEAD"))) === false) {
    return root;
  }
  throw new QuasitError(codes.invalid, root + " is not a git repository: it has no .git directory, HEAD and objects");
}
