import { type GitRepository, rootFile } from "@quasit/catalog";
import { codes } from "@quasit/core";

import { describe, stage } from "./stages.js";
import { filesAt, refuseShallow } from "./workspace-commit.js";
import { type LoadedWorkspace, loadWorkspace } from "./workspace-load.js";

/** A pull's refusal: its code and the sentence that says why, which names no secret and no value of a file. */
export class Refusal extends Error {
  constructor(
    readonly code: "not_fast_forward" | "rejected" | "unavailable" | "closed",
    readonly reason: string,
    readonly to?: string,
  ) {
    super(reason);
  }
}

/** The pull's refusal, as `closed` if it failed a check after shutdown began, because then nothing could apply. */
export function closedIf(closing: boolean, error: unknown) {
  const refusal = error instanceof Refusal ? error : new Refusal("rejected", describe(error, "The pull failed"));
  const checked = refusal.code === "rejected" || refusal.code === "not_fast_forward";
  return closing && checked ? new Refusal(codes.closed, "The server is closing", refusal.to) : refusal;
}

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
