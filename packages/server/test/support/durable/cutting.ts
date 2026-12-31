import { codes, type Invocation, type JsonObject, QuasitError, type TaskDriver } from "@quasit/core";
import { createTypeScriptDriver } from "@quasit/driver-typescript";

import { holdingBefore } from "./holding.ts";
import { launchedLibrary } from "./library.ts";

/** Where a run stops for good, so that its process can be killed there. */
export interface Cut {
  /** The step of this number is never handed to the database. */
  readonly before?: number;
  /** The run never hears that its step of this number was stored. */
  readonly after?: number;
}

const cuts = new Map<string, Cut>();
const reached = new Map<string, string>();

/** Cut the run, which must not have begun. */
export const cutRun = (id: string, cut: Cut) => cuts.set(id, cut);

/** The step at which the run stopped at its cut, by its number and its name without the digest. */
export const reachedCut = (id: string) => reached.get(id);

/** Let the runs of the library that is launched stop at their cuts. */
export function stopAtCuts() {
  const library = launchedLibrary();
  const store = library.recordOperationResult.bind(library);
  library.recordOperationResult = async (id, step, name, ...rest) => {
    const stop = () => {
      reached.set(id, `${String(step)} ${name.replace(/:[^:]*$/, "")}`);
      return new Promise<never>(() => undefined);
    };
    const cut = cuts.get(id);
    if (cut?.before === step) {
      await stop();
    }
    await store(id, step, name, ...rest);
    if (cut?.after === step) {
      await stop();
    }
  };
}

/** What passes at once on the clock that the runs of this process go by. */
const skippedMs = 120_000;

/** As if the process had been busy for so long: no timer is called for it. The library's own timeouts do not see it. */
export function skipTime() {
  const now = performance.now.bind(performance);
  performance.now = () => now() + skippedMs;
}

/** The time passes right before a call by the alias `late` reaches the engine. */
function latening(invocation: Invocation): Invocation {
  const call = (alias: string, input: JsonObject) => {
    if (alias === "late") {
      skipTime();
    }
    return invocation.call(alias, input);
  };
  return Object.create(invocation, { call: { value: call } }) as Invocation;
}

/** What comes of a task of this name once it has done its work. */
const endings: Record<string, () => void> = {
  "jobs/slow": skipTime,
  "jobs/cancelled": () => {
    throw new QuasitError(codes.cancelled, "The driver cancelled the task");
  },
};

/**
 * The driver of TypeScript tasks, some of which it hinders by their names and by the aliases that they call. A call by
 * the alias `held` never reaches the engine.
 */
export function hinderingSandboxes(): TaskDriver {
  const driver = holdingBefore(createTypeScriptDriver({ timeoutMs: 600_000 }), "held");
  return {
    ...driver,
    open: async (artifact, contract, invocation) => {
      const execution = await driver.open(artifact, contract, latening(invocation));
      const run = async (input: JsonObject) => {
        const output = await execution.run(input);
        endings[contract.name]?.();
        return output;
      };
      return { run, dispose: () => execution.dispose() };
    },
  };
}
