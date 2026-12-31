import { type Closing, committedGeneration, type Dependencies, restore, type Transition } from "./closing.js";
import { type Held, prepare } from "./preparation.js";

export type { Held, Preparation } from "./preparation.js";

/** Whether a dependency has a target in the intended generation. */
export type Target = "present" | "missing";

/** What an installation built. */
export interface Built {
  /** It may be asynchronous. */
  readonly release: () => void | Promise<void>;
}

/**
 * A change of the dependencies it closed. Each of which it is still the latest change stays closed until its outcome is
 * told, for as long as that takes. One that a later change has closed is ready again once the later one has committed
 * and installed it, though the outcome of this one is still unknown.
 */
export interface Replacement {
  /** Tell that the transaction is known to have committed. The first outcome told is final. */
  readonly committed: () => void;
  /**
   * Tell that the transaction is known to have changed nothing; an error or a lost connection is no such knowledge.
   * Each dependency that no later change has closed is as ready as before, but what was prepared stays revoked.
   */
  readonly rolledBack: () => void;
  /**
   * Install a dependency with `build` and open it, and tell whether it was opened. The change may open a dependency
   * when it has committed, is the latest change of it, has a target for it and has not opened it yet. That is checked
   * when this is called, and nothing is built when it does not hold. It is checked again when the build ends, and what
   * was built is released when it no longer holds. What happened in between is not looked at.
   * The answer waits for that release, and never comes if the release never ends.
   *
   * `false` does not tell why. A change that answered `false` while a later change of the dependency was open can be
   * the only one able to open it once the later one rolls back. So keep the change, and try again when the outcome of
   * the later one is known. It can be tried again after a failure too.
   */
  readonly install: (id: string, build: () => Promise<Built>) => Promise<boolean>;
}

/** Whether installing `id` for `closing` would open it now. */
const awaitsInstall = (dependencies: Dependencies, id: string, closing: Closing) =>
  dependencies.get(id) === closing && closing.transition.outcome === "committed" && !closing.missing && !closing.access;

async function install(dependencies: Dependencies, id: string, closing: Closing, build: () => Promise<Built>) {
  if (!awaitsInstall(dependencies, id, closing)) {
    return false;
  }
  let built: Built | undefined;
  try {
    built = await build();
    if (awaitsInstall(dependencies, id, closing)) {
      closing.failed = false;
      closing.access = Symbol(id);
      return true;
    }
    await built.release();
  } catch {
    // An error of the build or the release is dropped, since it can quote a credential.
    closing.failed ||= !built && awaitsInstall(dependencies, id, closing);
  }
  return false;
}

function close(dependencies: Dependencies, generation: number, affected: ReadonlyMap<string, Target>): Replacement {
  const transition: Transition = { generation };
  const closings = new Map<string, Closing>();
  for (const [id, target] of affected) {
    const closing = { transition, missing: target === "missing", before: dependencies.get(id), failed: false };
    closings.set(id, closing);
    dependencies.set(id, closing);
  }
  return {
    committed() {
      transition.outcome ??= "committed";
      if (transition.outcome === "committed") {
        closings.forEach(closing => (closing.before = undefined));
      }
    },
    rolledBack() {
      transition.outcome ??= "rolled back";
      if (transition.outcome === "rolled back") {
        closings.forEach((closing, id) => {
          restore(dependencies, id, closing);
        });
      }
    },
    async install(id, build) {
      const closing = closings.get(id);
      return closing !== undefined && install(dependencies, id, closing, build);
    },
  };
}

/**
 * Decides whether work may start on the resources it depends on, each known by an opaque ID, while they are replaced.
 * Nothing is ready until it is installed. Work that has started is left alone: it ends on the resources it holds.
 */
export function resourceGates() {
  const dependencies: Dependencies = new Map();
  return {
    /**
     * Close every dependency of `affected` and revoke what was prepared on it, before this returns, for a transaction
     * that is to commit `generation`. Call it before the transaction starts to commit.
     */
    close: (generation: number, affected: ReadonlyMap<string, Target>) => close(dependencies, generation, affected),
    prepare: (closure: readonly string[], acquire: () => Held) => prepare(dependencies, closure, acquire),
    /** The generation of the last change of `id` that is known to have committed. */
    generation: (id: string) => committedGeneration(dependencies.get(id)),
    /** The dependencies that are closed and for which an installation of their latest change has failed. */
    failed: () => [...dependencies].filter(([, closing]) => closing.failed).map(([id]) => id),
  };
}

export type ResourceGates = ReturnType<typeof resourceGates>;
