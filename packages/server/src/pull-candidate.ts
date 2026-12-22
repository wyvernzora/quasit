import { type GitRepository, rootFile } from "@quasit/catalog";

import { Refusal } from "./pull-answer.js";
import { describe, stage } from "./stages.js";
import { filesAt, refuseShallow } from "./workspace-commit.js";
import { type LoadedWorkspace, loadWorkspace } from "./workspace-load.js";

/** The commit `ref` names now, from a repository checked again not to be shallow. */
export async function candidateCommit(repository: GitRepository, workspace: string, ref: string) {
  try {
    await refuseShallow(repository, workspace);
    return await stage("The ref could not be resolved", () => repository.resolve(ref));
  } catch (error) {
    throw new Refusal("rejected", describe(error, "The ref could not be resolved"));
  }
}

/** Refuse a candidate that does not descend from the deployed commit, which a fast-forward cannot reach. */
export async function refuseRewrite(repository: GitRepository, from: string, to: string) {
  const descends = await stage("The ancestry could not be read", () => repository.isAncestor(from, to)).catch(
    (error: unknown) => {
      throw new Refusal("rejected", describe(error, "The ancestry could not be read"), to);
    },
  );
  if (!descends)
    throw new Refusal("not_fast_forward", `${to.slice(0, 12)} does not descend from ${from.slice(0, 12)}`, to);
}

/**
 * Load the candidate as start-up would and close its connections, which loading opened without contacting anything.
 * Anything start-up refuses is refused here.
 */
export async function loadCandidate(
  repository: GitRepository,
  to: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<LoadedWorkspace> {
  try {
    const candidate = await loadWorkspace(await filesAt(repository, to), env);
    await candidate.connections.close();
    return candidate;
  } catch (error) {
    throw new Refusal("rejected", describe(error, "The candidate could not be loaded"), to);
  }
}

/** Whether `quasit.yaml` or `connections.yaml` differs as text between the two commits, absent included. */
export async function configChanged(repository: GitRepository, from: string, to: string) {
  try {
    for (const file of ["quasit.yaml", "connections.yaml"])
      if ((await rootFile(repository, from, file)) !== (await rootFile(repository, to, file))) return true;
    return false;
  } catch (error) {
    throw new Refusal("rejected", describe(error, "The configuration could not be compared"), to);
  }
}
