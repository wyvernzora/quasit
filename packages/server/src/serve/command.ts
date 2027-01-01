import type { ApiOptions } from "../api/options.js";
import { openServer } from "../server/open.js";
import type { Server, ServerHost } from "../server/host.js";
import type { OpeningEvents } from "../server/saved/config.js";
import { describe } from "../server/stages.js";

import { jsonLines } from "./json-lines.js";
import { parse, type SavedOptions, usage, type WorkspaceOptions } from "./arguments.js";
import { endings } from "./endings.js";
import { forcedEnd } from "./forced-end.js";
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
  /**
   * Ends the process, whatever still goes on in it. Called at the end of a server of saved tasks, which keeps the
   * lock of its database until then if something of it did not stop.
   */
  readonly exit?: (status: number) => void;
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
  const write = jsonLines(log);
  if ("workspace" in options) {
    return untilStopped(options, host, write);
  }
  const end = forcedEnd(host.signals, options.graceSeconds);
  const ended = Promise.race([untilStopped(options, host, write, end), end.over]);
  const status = await ended.catch((failure: unknown) => shutdownFailed(write, failure));
  end.stopListening();
  host.exit?.(status);
  return status;
}

type Write = ReturnType<typeof jsonLines>;
type Options = WorkspaceOptions | SavedOptions;

/** Open what the options ask for. `entry` is the line that tells that it is ready. */
async function open(options: Options, host: ServeHost, log: Write, opening: OpeningEvents) {
  if ("workspace" in options) {
    const { env, encryptionKey, inference } = host;
    const server = await openServer({ ...options, env, encryptionKey, inference, log });
    return { server, entry: () => readyEntry(server, options) };
  }
  // Loaded only here, since a server with a workspace needs nothing of the library of durable runs.
  const { openSavedTasks } = await import("./saved.js");
  const server = await openSavedTasks(options, host, log, opening);
  const { runs, healthPort, apiPort, asksForToken } = server;
  const told = { healthPort, apiPort, asksForToken };
  return { server, entry: () => ({ level: "info", msg: "ready", runs: runs.status, ...told }) };
}

/** Serve until a signal or the loss of the database, and give the exit status. */
async function untilStopped(options: Options, host: ServeHost, write: Write, end?: ReturnType<typeof forcedEnd>) {
  const { signals } = host;
  const { graceSeconds } = options;
  const stop = Promise.withResolvers<undefined>();
  let server: Pick<Server, "lost" | "close"> | undefined;
  const { onTerm, onInt, opened } = signalReactor(write, graceSeconds, stop, () => server);
  listen(signals, onTerm, onInt);
  // A signal listener does not keep Node running, so hold the event loop until shutdown ends.
  const aliveTimer = setInterval(() => undefined, 1 << 30);
  try {
    let entry;
    const startFailed = failedStart(write, options);
    const onFailure = (failure: unknown) => {
      end?.onFailedStart();
      startFailed(failure);
    };
    try {
      ({ server, entry } = await open(options, host, write, { onLost: end?.onLost, onFailure }));
    } catch (failure) {
      startFailed(failure);
      return 1;
    }
    try {
      write(entry());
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
    unlisten(signals, onTerm, onInt);
  }
}

function listen(signals: ServeHost["signals"], onTerm: () => void, onInt: () => void) {
  signals.on("SIGTERM", onTerm);
  signals.on("SIGINT", onInt);
}

function unlisten(signals: ServeHost["signals"], onTerm: () => void, onInt: () => void) {
  signals.off("SIGTERM", onTerm);
  signals.off("SIGINT", onInt);
}

/** Log why start-up failed, once, though a failure is told of before what is open is closed and comes out after it. */
function failedStart(write: Write, options: Options) {
  let isTold = false;
  return (failure: unknown) => {
    if (!isTold) {
      const named = "workspace" in options && { workspace: options.workspace };
      const error = describe(failure, "The server could not start");
      write({ level: "error", msg: "start-up failed", ...named, error });
    }
    isTold = true;
  };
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
function readyEntry(server: Server, { workspace, ref, overlays, publish }: WorkspaceOptions) {
  const { commit, tasks, workflows, history, healthPort, apiPort } = server;
  const ready = { level: "info", msg: "ready", workspace, ref, commit, tasks, workflows, history, overlays };
  return { ...ready, publish, healthPort, apiPort };
}
