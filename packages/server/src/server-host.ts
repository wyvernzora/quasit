import type { Engine, TaskDriver, TriggerStore } from "@quasit/core";
import type { InferenceDriverOptions } from "@quasit/driver-inference";

import type { LogEntry } from "./trigger-run.js";

export interface ServerHost {
  readonly workspace: string;
  /**
   * The directory under which run history is written, as `history/`. Defaults to the workspace. Unused when `env` sets
   * `DATABASE_URL`, because history is then kept in that database.
   */
  readonly state?: string;
  /** Answer `/healthz` on this port, on every interface. 0 picks a free port. Without it, nothing listens. */
  readonly healthPort?: number;
  /**
   * Serve the HTTP API on this port of 127.0.0.1 only, because it is unauthenticated and starts runs. 0 picks a free
   * port. Without it, nothing listens.
   */
  readonly apiPort?: number;
  /**
   * Secrets for `connections.yaml` are read from here, and so is `DATABASE_URL`, a Postgres connection string that keeps
   * run history and trigger state in that database. It is a secret too: no log entry or error quotes it.
   */
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * Opens the inference driver once, for every model a task may name, with the options derived from `quasit.yaml`.
   * The engine closes it.
   */
  readonly inference: (options: InferenceDriverOptions) => Promise<TaskDriver>;
  /**
   * Each trigger's cursor and last poll, by trigger ID. Defaults to the database's store with `DATABASE_URL`, and
   * otherwise to a store that the process loses when it ends.
   */
  readonly triggers?: TriggerStore;
  /**
   * Receives one entry per trigger, notification and API run event, and `database lost`. An entry never holds a payload,
   * an item, a cursor or a setting.
   */
  readonly log?: (entry: LogEntry) => unknown;
}

export interface Server {
  readonly engine: Engine;
  /** The number of tasks the workspace held at start-up. Tasks are read again for every run. */
  readonly tasks: number;
  /** The number of triggers read at start-up. Changing a trigger needs a restart. */
  readonly triggers: number;
  /** Where run history is kept: in the database that `DATABASE_URL` names, or in files under the state directory. */
  readonly history: "postgres" | "files";
  /** The port the health check listens on, or undefined without one. */
  readonly healthPort: number | undefined;
  /** The port the HTTP API listens on, or undefined without one. */
  readonly apiPort: number | undefined;
  /**
   * Resolves if the database's lock connection is lost before `close` has closed the database, once `database lost` is
   * logged and the server has begun to close with no grace, cancelling a drain already under way. Never resolves without
   * a database, and never rejects.
   */
  readonly lost: Promise<void>;
  /**
   * Close the health check and the API first, so that a probe fails and no run is asked for while the server drains.
   * Then stop admission at once, give admitted runs `graceMs` to finish, cancel the rest, wait for them, then close the
   * connections. Every call returns the same promise. A later call can only shorten the grace.
   */
  close(options: { graceMs: number }): Promise<void>;
}
