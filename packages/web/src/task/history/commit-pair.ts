import { ApiError } from "../../api/client.js";
import type { Files } from "../../editor/overlay.js";
import { shortCommit } from "../../runs/words.js";

/** The files of a commit and of the one it is compared with, or which of the two has a workspace that does not load. */
export type PairFiles =
  | { readonly files: readonly [Files | undefined, Files] }
  | { readonly unloadable: "commit" | "base"; readonly message: string };

/** A commit's files, or the catalog's message when the server refuses its workspace with `400`, which reading again cannot help. */
const filesOf = (read: (commit: string) => Promise<Files>, commit: string) =>
  read(commit).then(
    files => ({ files }),
    (error: unknown) => {
      if (error instanceof ApiError && error.status === 400) {
        return { message: error.message };
      }
      throw error;
    },
  );

/**
 * The files of `commit` and of `base`, the commit it is compared with or `null` when every file is new, or which of
 * the two does not load, the one in view first. Any other failure rejects, to be tried again.
 */
export async function pairFiles(
  read: (commit: string) => Promise<Files>,
  commit: string,
  base: string | null,
): Promise<PairFiles> {
  const [old, now] = await Promise.all([
    base === null ? { files: undefined } : filesOf(read, base),
    filesOf(read, commit),
  ]);
  if ("message" in now) {
    return { unloadable: "commit", message: now.message };
  }
  if ("message" in old) {
    return { unloadable: "base", message: old.message };
  }
  return { files: [old.files, now.files] };
}

/** Which commit's workspace does not load, the one in view or the one before it that it is compared with, and why. */
export function unloadableText(
  { unloadable, message }: { unloadable: "commit" | "base"; message: string },
  commit: string,
  base: string | null,
) {
  const which =
    unloadable === "commit"
      ? shortCommit(commit) + ", the commit in view,"
      : shortCommit(base ?? "") + ", the commit before this one that it is compared with,";
  return "The workspace at " + which + " does not load: " + message;
}
