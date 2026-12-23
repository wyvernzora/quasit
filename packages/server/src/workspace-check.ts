import type { Overlay, OverlayCatalog } from "@quasit/catalog";
import { codes, type BindingChecks, QuasitError, type ToolSource } from "@quasit/core";
import { checkLimits, type CheckLimits, checkTasks } from "@quasit/driver-typescript";

import { byPosition, type Diagnostic, loadDiagnostic } from "./check-diagnostics.js";
import { bounded, checkQueue } from "./check-queue.js";
import { sourceListing } from "./contract-list.js";
import { OverlaidRefusal } from "./mount-names.js";
import { triggerDiagnostics } from "./trigger-diagnostics.js";
import { checkWorkspaceTasks, type TypedTask, type Unverified } from "./workspace-bindings.js";

/** The answer of `POST /check`. */
export interface CheckAnswer {
  readonly ok: boolean;
  readonly diagnostics: readonly Diagnostic[];
  readonly unreachable: readonly string[];
  readonly unusable: readonly string[];
  readonly unverified: readonly Unverified[];
  /** The generated declarations of each TypeScript task under `tasks/` or `workflows/`, by the path to write them at. */
  readonly types: Readonly<Record<string, string>>;
  readonly commit?: string;
}

export interface WorkspaceCheck extends Omit<BindingChecks, "tasks" | "listed"> {
  readonly catalog: OverlayCatalog;
  readonly sources: readonly ToolSource[];
  /** How the catalog's labels of the workspace begin, each followed by a path from its root. */
  readonly roots: readonly string[];
  readonly limits?: CheckLimits;
}

/** The type-check's findings, and the declarations of each task a checkout holds, by where they belong. */
async function typeCheck(
  typed: readonly TypedTask[],
  run: (tasks: TypedTask["job"][]) => ReturnType<typeof checkTasks>,
) {
  const diagnostics: Diagnostic[] = [];
  const types: Record<string, string> = {};
  const checked = typed.length ? await run(typed.map(({ job }) => job)) : [];
  typed.forEach(({ directory, at, job }, index) => {
    const result = checked[index];
    if (!result) return;
    const file = directory + "/task.yaml";
    if (result.declarations === undefined)
      diagnostics.push({ file, code: "untyped", message: "The task's own schemas could not be converted to types" });
    else if (/^(tasks|workflows)\//.test(directory)) types[directory + "/types.d.ts"] = result.declarations;
    for (const alias of result.untyped) {
      const message = `The schemas the tool ${alias} binds could not be converted to types; it is typed as unknown`;
      const position = at(["tools", job.tools.findIndex(tool => tool.alias === alias)]);
      diagnostics.push({ file, ...position, code: "untyped", message });
    }
    for (const { file: name, ...problem } of result.problems)
      diagnostics.push({ file: directory + "/" + name, ...problem });
  });
  return { diagnostics, types };
}

/**
 * Check the workspace a run started now would read, under `overlay`, without running anything: its load, every
 * binding, the triggers as start-up checks them, and each TypeScript task's types, in one worker at a time. The whole
 * check, its load, listing and wait in line included, has the deadline of `limits`; past it, or when `signal` aborts, it
 * rejects and stops the listing and the worker. A workspace the catalog refuses is answered as one diagnostic. The
 * answer names the commit the load read.
 */
export function workspaceChecker({ catalog, sources, roots, limits = checkLimits, ...bindings }: WorkspaceCheck) {
  const queue = checkQueue();
  return (overlay: Overlay, signal: AbortSignal): Promise<CheckAnswer> => {
    const deadline = Date.now() + limits.timeoutMs;
    return bounded(deadline, signal, stop => check(overlay, deadline, stop));
  };
  async function check(overlay: Overlay, deadline: number, signal: AbortSignal): Promise<CheckAnswer> {
    const loading = catalog.overlaid(overlay).catch((error: unknown) => {
      if (error instanceof QuasitError && error.code === codes.invalid) return error;
      throw error;
    });
    const [loaded, listing] = await Promise.all([loading, sourceListing(sources, undefined, signal)]);
    const { unreachable, unusable } = listing;
    if (loaded instanceof QuasitError) {
      const diagnostics = [loadDiagnostic(loaded.code, loaded.message, roots)];
      const commit = loaded instanceof OverlaidRefusal ? loaded.commit : undefined;
      const answer = { ok: false, diagnostics, unreachable, unusable, unverified: [], types: {} };
      return { ...answer, ...(commit !== undefined && { commit }) };
    }
    const found = checkWorkspaceTasks(loaded, { ...bindings, listed: listing.tools });
    const triggers = triggerDiagnostics(loaded);
    const remaining = () => ({ ...limits, timeoutMs: Math.max(1, deadline - Date.now()) });
    const typing = await typeCheck(found.typed, jobs =>
      queue(deadline, signal, () => checkTasks(jobs, signal, remaining())),
    );
    const diagnostics = [...found.diagnostics, ...triggers, ...typing.diagnostics].sort(byPosition);
    const { commit } = loaded;
    const answer = { ok: !diagnostics.length, diagnostics, unreachable, unusable, unverified: found.unverified };
    return { ...answer, types: typing.types, ...(commit !== undefined && { commit }) };
  }
}
