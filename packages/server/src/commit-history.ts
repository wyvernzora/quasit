import { GitError, type GitRepository } from "@quasit/catalog";
import { codes, QuasitError } from "@quasit/core";

/**
 * Whether `name` is the full object name of `deployed` or of a commit reachable from it. Any other name, such as an
 * abbreviated one or one that starts with `-`, is refused before git reads it, so it is `false` as a commit the
 * repository does not hold and one that is not an ancestor are. A repository that cannot be read rejects.
 */
export async function inHistory(repository: GitRepository, name: string, deployed: string) {
  try {
    if (!(await repository.holds(name))) return false;
  } catch (error) {
    if (error instanceof GitError) throw error;
    return false;
  }
  return repository.isAncestor(name, deployed);
}

/**
 * Read through the repository, where a git command that fails means a repository that cannot be read now. A refusal of
 * the deployed catalog's load carries such a failure as its cause.
 */
export async function readable<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (error) {
    const failed = error instanceof GitError || (error instanceof Error && error.cause instanceof GitError);
    if (failed) throw new QuasitError(codes.unavailable, "The repository could not be read");
    throw error;
  }
}
