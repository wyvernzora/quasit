import type { Overlay, OverlayCatalog } from "@quasit/catalog";
import { codes, type BindingChecks, QuasitError } from "@quasit/core";
import { checkLimits, type CheckLimits, checkTasks } from "@quasit/driver-typescript";

import type { Lease } from "../connections/lease.js";
import { sourceListing } from "../contracts/list.js";
import { readable } from "../workspace/repository-read.js";

import { byPosition, type Diagnostic, loadDiagnostic } from "./diagnostics.js";
import { bounded, checkQueue } from "./queue.js";
import { OverlaidRefusal } from "./mount-names.js";
import { type Reference, typeFindings, type Unreferenced } from "./type-findings.js";
import { checkWorkspaceTasks, type Unverified } from "./bindings.js";

/** The answer of `POST /check`. */
export interface CheckAnswer {
  readonly ok: boolean;
  readonly diagnostics: readonly Diagnostic[];
  readonly unreachable: readonly string[];
  readonly unusable: readonly string[];
  readonly unverified: readonly Unverified[];
  readonly references: readonly Reference[];
  readonly unreferenced: readonly Unreferenced[];
  /** The generated declarations of each TypeScript task under `tasks/`, by the path to write them at. */
  readonly types: Readonly<Record<string, string>>;
  readonly commit?: string;
}

export interface WorkspaceCheck extends Omit<BindingChecks, "tasks" | "listed"> {
  readonly catalog: OverlayCatalog;
  /** Holds the connections a check started with until it ends. */
  readonly connections: () => Lease;
  /** How the catalog's labels of the workspace begin, each followed by a path from its root. */
  readonly roots: readonly string[];
  readonly limits?: CheckLimits;
}

/**
 * Check the workspace a run started now would read, under `overlay`, without running anything: its load, every
 * binding and each TypeScript task's types, in one worker at a time. The whole
 * check, its load, listing and wait in line included, has the deadline of `limits`; past it, or when `signal` aborts, it
 * rejects and stops the listing and the worker. A workspace the catalog refuses is answered as one diagnostic, but a
 * repository that cannot be read rejects as `unavailable`, since nothing in the workspace is at fault. The answer names
 * the commit the load read.
 */
export function workspaceChecker({ catalog, connections, roots, limits = checkLimits, ...bindings }: WorkspaceCheck) {
  const queue = checkQueue();
  return (overlay: Overlay, signal: AbortSignal): Promise<CheckAnswer> => {
    const deadline = Date.now() + limits.timeoutMs;
    const held = connections();
    return bounded(deadline, signal, stop => check(overlay, deadline, stop, held)).finally(held.release);
  };
  async function check(overlay: Overlay, deadline: number, signal: AbortSignal, held: Lease): Promise<CheckAnswer> {
    const loading = readable(() => catalog.overlaid(overlay)).catch((error: unknown) => {
      if (error instanceof QuasitError && error.code === codes.invalid) {
        return error;
      }
      throw error;
    });
    const [loaded, listing] = await Promise.all([loading, sourceListing(held.sources, undefined, signal)]);
    const { unreachable, unusable } = listing;
    if (loaded instanceof QuasitError) {
      const diagnostics = [loadDiagnostic(loaded.code, loaded.message, roots)];
      const commit = loaded instanceof OverlaidRefusal ? loaded.commit : undefined;
      const lists = { unverified: [], references: [], unreferenced: [] };
      const answer = { ok: false, diagnostics, unreachable, unusable, ...lists, types: {} };
      return { ...answer, ...(commit !== undefined && { commit }) };
    }
    const found = checkWorkspaceTasks(loaded, { ...bindings, listed: listing.tools }, held.broken);
    const remaining = () => ({ ...limits, timeoutMs: Math.max(1, deadline - Date.now()) });
    const typing = await typeFindings(found.typed, jobs =>
      queue(deadline, signal, () => checkTasks(jobs, signal, remaining())),
    );
    const diagnostics = [...found.diagnostics, ...typing.diagnostics].sort(byPosition);
    const { commit } = loaded;
    const answer = { ok: !diagnostics.length, diagnostics, unreachable, unusable, unverified: found.unverified };
    const { references, unreferenced, types } = typing;
    return { ...answer, references, unreferenced, types, ...(commit !== undefined && { commit }) };
  }
}
