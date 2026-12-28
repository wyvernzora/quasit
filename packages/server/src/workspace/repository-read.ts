import { GitError } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";

/** What a repository that cannot be read is answered with, in place of anything git printed. */
export const unreadableMessage = "The repository could not be read";

/** Whether `error` is a git command that failed, or a refusal of a catalog's load that carries one as its cause. */
export function gitFailed(error: unknown) {
  return error instanceof GitError || (error instanceof Error && error.cause instanceof GitError);
}

/**
 * Read through the repository, where a git command that fails means a repository that cannot be read now, not a
 * workspace at fault, so it is `unavailable` and nothing of what git printed, which may name paths on disk, is passed
 * on.
 */
export async function readable<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    if (gitFailed(error)) {
      throw new QuasitError(codes.unavailable, unreadableMessage);
    }
    throw error;
  }
}
