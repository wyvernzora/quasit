import type { Engine, TaskDriver, TriggerStore } from "@quasit/core";
import type { InferenceDriver, InferenceDriverOptions } from "@quasit/driver-inference";
import type { CheckLimits } from "@quasit/driver-typescript";

import type { LogEntry } from "./trigger-run.js";

export interface ServerHost {
  /** A working tree, or with `ref` a git repository, bare or not. */
  readonly workspace: string;
  /**
   * Run the deployed commit, kept in the key-value store: the one stored, or without one the commit this ref or object
   * name resolves to at start-up, which is then stored. Every workspace file is read from that commit and none from a
   * working tree, and every run records the commit. Without it the working tree is read.
   */
  readonly ref?: string;
  /**
   * Keep run history and trigger state in memory, which the process loses when it ends. Exactly one of this and a
   * non-empty `DATABASE_URL` in `env` must be given: start-up refuses neither and both.
   */
  readonly memory?: boolean;
  /**
   * A file holding a settings document, in JSON-compatible YAML, that start-up stores as the first one, version 1. Only
   * with `memory`, because a database keeps the document it was given.
   */
  readonly settings?: string;
  /**
   * Let a request to the HTTP API carry an overlay of changed task files, which the server loads in place of what it
   * reads for that request alone. Without it, a request that carries one is refused before anything is loaded.
   */
  readonly overlays?: boolean;
  /**
   * Let `POST /files` write a checked overlay into the working tree. A server that runs a commit, with `ref`, has no
   * working tree to write, so start-up refuses both.
   */
  readonly save?: boolean;
  /** How long one `POST /check` may take, its wait in line included, and its worker's memory. Defaults to 60 s, 512 MiB. */
  readonly checkLimits?: CheckLimits;
  /** Answer `/healthz` and `/metrics` on this port, on every interface. 0 picks a free port. Without it, nothing listens. */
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
   * The engine closes it. When the driver has `stats`, as the inference driver does, `/metrics` reads it at each scrape.
   */
  readonly inference: (options: InferenceDriverOptions) => Promise<TaskDriver & { stats?: InferenceDriver["stats"] }>;
  /**
   * Each trigger's cursor and last poll, by trigger ID. Defaults to the database's store with `DATABASE_URL`, and with
   * `memory` to a store that the process loses when it ends.
   */
  readonly triggers?: TriggerStore;
  /**
   * Receives one entry per trigger, notification, API run and pull event, and `database lost`. An entry never holds a payload,
   * an item, a cursor or a setting.
   */
  readonly log?: (entry: LogEntry) => unknown;
}

export interface Server {
  readonly engine: Engine;
  /** The full object name of the deployed commit, which a pull moves, or undefined for a working tree. */
  readonly commit: string | undefined;
  /**
   * The number of tasks the workspace held at start-up, or at the commit pulled last. A working tree's tasks are read
   * again for every run.
   */
  readonly tasks: number;
  /** The number of triggers read at start-up, or at the commit pulled last. Otherwise changing one needs a restart. */
  readonly triggers: number;
  /** Where run history is kept: in the database that `DATABASE_URL` names, or in memory. */
  readonly history: "postgres" | "memory";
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
   * Resolves once a pull has stored a commit whose `quasit.yaml` or `connections.yaml` differs from the running one's and
   * its answer has been sent. The server cannot apply that while running and goes on as it was until it is closed, so
   * that a start on the same store runs the stored commit. Never resolves without a ref, and never rejects.
   */
  readonly restart: Promise<void>;
  /**
   * Close the health check and the API first, so that a probe fails and no run is asked for while the server drains.
   * Then stop admission at once, give admitted runs `graceMs` to finish, cancel the rest, wait for them, then close the
   * connections. Every call returns the same promise. A later call can only shorten the grace.
   */
  close(options: { graceMs: number }): Promise<void>;
}
