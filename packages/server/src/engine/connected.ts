import type { Engine, InvokeOptions } from "@quasit/core";

import type { Lease } from "../connections/lease.js";

/**
 * The engine with each run on the connections held when it starts, as its own sources, which it holds until it has
 * settled. A run that is not admitted has bound nothing, so it releases them at once.
 */
export function connectedEngine(engine: Engine, acquire: () => Lease): Engine {
  const start: Engine["start"] = async (name, input, options) => {
    const held = acquire();
    // The engine reads the other options through this one, wherever the caller defined them.
    const own = Object.create(options ?? null, { sources: { value: held.sources } }) as InvokeOptions;
    try {
      const handle = await engine.start(name, input, own);
      void handle.settled.then(held.release);
      return handle;
    } catch (error) {
      held.release();
      throw error;
    }
  };
  return {
    runs: engine.runs,
    start,
    invoke: async (name, input, options) => (await start(name, input, options)).result,
    close: options => engine.close(options),
  };
}
