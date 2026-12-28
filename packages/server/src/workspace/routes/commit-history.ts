import { GitError, type GitRepository } from "@quasit/catalog";

/**
 * Whether `name` is the full object name of `deployed` or of a commit reachable from it. Any other name, such as an
 * abbreviated one or one that starts with `-`, is refused before git reads it, so it is `false` as a commit the
 * repository does not hold and one that is not an ancestor are. A repository that cannot be read rejects.
 */
export async function inHistory(repository: GitRepository, name: string, deployed: string) {
  try {
    if (!(await repository.holds(name))) {
      return false;
    }
  } catch (error) {
    if (error instanceof GitError) {
      throw error;
    }
    return false;
  }
  return repository.isAncestor(name, deployed);
}
