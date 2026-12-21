import type { Engine, TaskDriver, TriggerStore } from "@quasit/core";
import type { InferenceDriverOptions } from "@quasit/driver-inference";

import type { LogEntry } from "./trigger-run.js";

export interface ServerHost {
  readonly workspace: string;
  /** The directory under which run history is written, as `history/`. Defaults to the workspace. */
  readonly state?: string;
  /** Answer `/healthz` on this port, on every interface. 0 picks a free port. Without it, nothing listens. */
  readonly healthPort?: number;
  /**
   * Serve the HTTP API on this port of 127.0.0.1 only, because it is unauthenticated and starts runs. 0 picks a free
   * port. Without it, nothing listens.
   */
  readonly apiPort?: number;
  /** Secrets for `connections.yaml` are read from here. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * Opens the inference driver once, for every model a task may name, with the options derived from `quasit.yaml`.
   * The engine closes it.
   */
  readonly inference: (options: InferenceDriverOptions) => Promise<TaskDriver>;
  /** Each trigger's cursor and last poll, by trigger ID. Defaults to a store that the process loses when it ends. */
  readonly triggers?: TriggerStore;
  /** Receives one entry per trigger event. An entry never holds a payload, an item, a cursor or a setting. */
  readonly log?: (entry: LogEntry) => unknown;
}

export interface Server {
  readonly engine: Engine;
  /** The number of tasks the workspace held at start-up. Tasks are read again for every run. */
  readonly tasks: number;
  /** The number of triggers read at start-up. Changing a trigger needs a restart. */
  readonly triggers: number;
  /** The port the health check listens on, or undefined without one. */
  readonly healthPort: number | undefined;
  /** The port the HTTP API listens on, or undefined without one. */
  readonly apiPort: number | undefined;
  /**
   * Close the health check and the API first, so that a probe fails and no run is asked for while the server drains.
   * Then stop admission at once, give admitted runs `graceMs` to finish, cancel the rest, wait for them, then close the
   * connections. Every call returns the same promise. A later call can only shorten the grace.
   */
  close(options: { graceMs: number }): Promise<void>;
}
