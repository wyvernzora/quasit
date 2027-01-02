import type { TaskDriver } from "@quasit/core";
import type { InferenceDriver, InferenceDriverOptions } from "@quasit/driver-inference";

import type { Signal } from "./signals.js";

/** What the server reads from, and changes on, an inference driver that has them. */
type InferenceControls = Pick<InferenceDriver, "stats" | "setMaxSessions" | "setProviders">;

/** What the `serve` command takes from the process that it runs in. */
export interface ServeHost {
  /**
   * `DATABASE_URL` is read from here, the Postgres database with everything that the server stores, and the variables
   * by which it checks tokens. The URL is a secret: no log entry or error quotes it.
   */
  readonly env: Readonly<Record<string, string | undefined>>;
  /**
   * The text of `QUASIT_ENCRYPTION_KEY`, the standard base64 of the 32 bytes that the keys of the server are derived
   * from. Without it, and with text that is not such a key, start-up fails.
   */
  readonly encryptionKey?: string | undefined;
  /**
   * Opens the inference driver once, for every model a task may name, with the cap on sessions of the live settings.
   * The server closes it. When the driver has `stats`, as the inference driver does, `/metrics` reads it at each scrape,
   * and when it has `setMaxSessions` each cap the settings apply later is given to it, as the providers of the settings
   * are with their keys when it has `setProviders`.
   */
  readonly inference: (options: InferenceDriverOptions) => Promise<TaskDriver & Partial<InferenceControls>>;
  /** `process` in production. The first signal drains, a second cancels what is still running. */
  readonly signals: {
    on(signal: Signal, listener: () => void): unknown;
    off(signal: Signal, listener: () => void): unknown;
  };
  /**
   * Ends the process, whatever still goes on in it. Called at the end of the server, which keeps the lock of its
   * database until then if something of it did not stop.
   */
  readonly exit?: (status: number) => void;
  /** Each event is one JSON line on `log`. Usage errors go to `error`. */
  readonly output?: Pick<Console, "log" | "error">;
}
