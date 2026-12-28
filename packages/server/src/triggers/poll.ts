import { codes, type Engine, type Json, QuasitError } from "@quasit/core";

import type { PolledTrigger } from "./server-trigger.js";

/** The items and next cursor of one poll, or the code it failed with. */
export type Polled = { items: Json[]; cursor?: Json } | { error: string };

export function code(error: unknown) {
  return error instanceof QuasitError ? error.code : codes.internal;
}

/**
 * Invoke the trigger's source once, without a run record. `settled` resolves once the source's execution has stopped,
 * which after a timeout can be long after the poll's outcome is known. It never rejects.
 */
export async function pollSource(
  engine: Engine,
  trigger: PolledTrigger,
  cursor: Json | undefined,
  signal: AbortSignal,
) {
  let settled: Promise<void> = Promise.resolve();
  const outcome = async (): Promise<Polled> => {
    try {
      const input = { settings: trigger.settings, ...(cursor !== undefined && { cursor }) };
      const handle = await engine.start(trigger.source, input, { record: false, signal });
      settled = handle.settled;
      const { output } = await handle.result;
      if (!Array.isArray(output.items)) {
        return { error: codes.invalid };
      }
      return { items: output.items, ...(output.cursor !== undefined && { cursor: output.cursor }) };
    } catch (error) {
      return { error: code(error) };
    }
  };
  const polled = await outcome();
  return { polled, settled };
}
