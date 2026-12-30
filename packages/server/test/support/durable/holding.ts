import type { Invocation, JsonObject, TaskDriver } from "@quasit/core";

/** The invocation, whose calls of this alias wait for the gate before the engine hears of them. */
function holding(invocation: Invocation, alias: string, gate: Promise<unknown>): Invocation {
  const call = async (called: string, input: JsonObject) => {
    if (called !== alias) {
      return invocation.call(called, input);
    }
    await gate;
    const reply = invocation.call(called, input);
    // What the sandbox reported came before there was a call to wait for.
    invocation.drained?.();
    return reply;
  };
  return Object.create(invocation, { call: { value: call } }) as Invocation;
}

/**
 * The driver, whose tasks wait right before they call `alias`, so that all that a run saved is of calls that ended. A
 * process that is to be killed there needs no gate that opens.
 */
export const holdingBefore = (
  driver: TaskDriver,
  alias: string,
  gate: Promise<unknown> = new Promise(() => undefined),
): TaskDriver => ({
  ...driver,
  open: (artifact, contract, invocation) => driver.open(artifact, contract, holding(invocation, alias, gate)),
});
