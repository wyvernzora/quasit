import type { ApiOptions } from "../api/options.js";
import { openServer } from "../server/open.js";
import type { Server, ServerHost } from "../server/host.js";
import { describe } from "../server/stages.js";

import { jsonLines } from "./json-lines.js";
import { parse, type ServeOptions, usage } from "./arguments.js";
import { endings } from "./endings.js";
import { type Signal, signalReactor } from "./signals.js";

export interface ServeHost extends Omit<
  ServerHost,
  "workspace" | "ref" | "memory" | "settings" | keyof ApiOptions | "healthPort" | "apiPort" | "triggers" | "log"
> {
  /** `process` in production. The first signal drains, a second cancels what is still running. */
  readonly signals: {
    on(signal: Signal, listener: () => void): unknown;
    off(signal: Signal, listener: () => void): unknown;
  };
  /** Each event is one JSON line on `log`. Usage errors go to `error`. */
  readonly output?: Pick<Console, "log" | "error">;
}

/** Handle the `serve` arguments that follow the executable, as in `usage`. Resolves with the exit status. */
export async function serveCommand(args: readonly string[], host: ServeHost): Promise<number> {
  const { log, error } = host.output ?? console;
  const options = parse(args);
  if (!options) {
    error(usage);
    return 2;
  }
  const { workspace, graceSeconds, ...settings } = options;
  const write = jsonLines(log);
  const stop = Promise.withResolvers<undefined>();
  let server: Server | undefined;
  const { onTerm, onInt, opened } = signalReactor(write, graceSeconds, stop, () => server);
  listen(host.signals, onTerm, onInt);
  // A signal listener does not keep Node running, so hold the event loop until shutdown ends.
  const aliveTimer = setInterval(() => undefined, 1 << 30);
  try {
    try {
      const { env, encryptionKey, inference } = host;
      server = await openServer({ workspace, ...settings, env, encryptionKey, inference, log: write });
    } catch (failure) {
      return startFailed(write, workspace, failure);
    }
    try {
      write(readyEntry(server, workspace, settings));
      const database = endings(server, stop);
      opened(server);
      await stop.promise;
      try {
        await server.close({ graceMs: database.lost ? 0 : graceSeconds * 1000 });
      } catch (failure) {
        return shutdownFailed(write, failure);
      }
      return stopped(write, database);
    } finally {
      // After a drain this returns the settled shutdown. After an unexpected failure it cancels what is running.
      await server.close({ graceMs: 0 }).catch(() => undefined);
    }
  } finally {
    clearInterval(aliveTimer);
    unlisten(host.signals, onTerm, onInt);
  }
}

type Write = ReturnType<typeof jsonLines>;

function listen(signals: ServeHost["signals"], onTerm: () => void, onInt: () => void) {
  signals.on("SIGTERM", onTerm);
  signals.on("SIGINT", onInt);
}

function unlisten(signals: ServeHost["signals"], onTerm: () => void, onInt: () => void) {
  signals.off("SIGTERM", onTerm);
  signals.off("SIGINT", onInt);
}

/** Log why start-up failed, and give the exit status. */
function startFailed(write: Write, workspace: string, failure: unknown) {
  write({ level: "error", msg: "start-up failed", workspace, error: describe(failure, "The server could not start") });
  return 1;
}

/** Log why shutdown failed, and give the exit status. */
function shutdownFailed(write: Write, failure: unknown) {
  write({ level: "error", msg: "shutdown failed", error: describe(failure, "The server did not stop cleanly") });
  return 1;
}

/** Log the end of a shutdown, and give the exit status: a lost database is a failure. */
function stopped(write: Write, database: { readonly lost: boolean }) {
  write({ level: "info", msg: "stopped" });
  return database.lost ? 1 : 0;
}

/** A listener that is not asked for has an undefined port, which is left out of the line. */
function readyEntry(
  server: Server,
  workspace: string,
  settings: Pick<ServeOptions, "ref" | "overlays" | "save" | "publish">,
) {
  const { commit, tasks, workflows, history, healthPort, apiPort } = server;
  const { ref, overlays, save, publish } = settings;
  const ready = { level: "info", msg: "ready", workspace, ref, commit, tasks, workflows, history, overlays, save };
  return { ...ready, publish, healthPort, apiPort };
}
