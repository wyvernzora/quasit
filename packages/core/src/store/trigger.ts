import type { Json } from "../json.js";

/** What the host remembers about one trigger between polls. */
export interface TriggerState {
  readonly cursor?: Json;
  /** When the last poll finished, in milliseconds since the Unix epoch. */
  readonly polledAt?: number;
  /** The error code of the last poll, absent when it succeeded. */
  readonly error?: string;
}

/** Keyed by trigger ID. `set` replaces the whole state. Snapshot values at write time and copy them on read. */
export interface TriggerStore {
  get(id: string): Promise<TriggerState | undefined>;
  set(id: string, state: TriggerState): Promise<void>;
}
