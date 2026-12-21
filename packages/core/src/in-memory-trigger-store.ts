import type { TriggerState, TriggerStore } from "./trigger-store.js";

/** Lost when the process ends. Each value is copied on write and on read. */
export function inMemoryTriggerStore(): TriggerStore {
  const states = new Map<string, TriggerState>();
  return {
    get(id) {
      const state = states.get(id);
      return Promise.resolve(state && structuredClone(state));
    },
    set(id, state) {
      states.set(id, structuredClone(state));
      return Promise.resolve();
    },
  };
}
