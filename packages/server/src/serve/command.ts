import type { OpeningEvents } from "../server/saved/config.js";
import { describe } from "../server/stages.js";

import { jsonLines } from "./json-lines.js";
import { parse, type ServeOptions, usage } from "./arguments.js";
import { endings } from "./endings.js";
import { forcedEnd } from "./forced-end.js";
import type { ServeHost } from "./host.js";
import type { ServedTasks } from "./saved.js";
import { signalReactor } from "./signals.js";

/** Handle the `serve` arguments that follow the executable, as in `usage`. Resolves with the exit status. */
export async function serveCommand(args: readonly string[], host: ServeHost): Promise<number> {
  const { log, error } = host.output ?? console;
  const options = parse(args);
  if (!options) {
    error(usage);
    return 2;
  }
  const writeLine = jsonLines(log);
  let isOver = false;
  const write: Write = entry => {
    if (!isOver) {
      writeLine(entry);
    }
  };
  const end = forcedEnd(host.signals, options.graceSeconds);
  const ended = Promise.race([untilStopped(options, host, write, end), end.over]);
  const status = await ended.catch((failure: unknown) => {
    const failed = shutdownFailed(write, failure);
    // What was given up goes on until the process has ended, and what it says would contradict this.
    isOver = true;
    return failed;
  });
  end.stopListening();
  host.exit?.(status);
  return status;
}

type Write = ReturnType<typeof jsonLines>;

/** Loaded only here, so that a signal while it loads is acted on, and a usage error does not wait for it. */
async function open(options: ServeOptions, host: ServeHost, log: Write, opening: OpeningEvents) {
  const { openSavedTasks } = await import("./saved.js");
  return openSavedTasks(options, host, log, opening);
}

/** Serve until a signal or the loss of the database, and give the exit status. */
async function untilStopped(options: ServeOptions, host: ServeHost, write: Write, end: ReturnType<typeof forcedEnd>) {
  const { signals } = host;
  const { graceSeconds } = options;
  const stop = Promise.withResolvers<undefined>();
  let server: ServedTasks | undefined;
  const { onTerm, onInt, opened } = signalReactor(write, graceSeconds, stop, () => server);
  listen(signals, onTerm, onInt);
  // A signal listener does not keep Node running, so hold the event loop until shutdown ends.
  const aliveTimer = setInterval(() => undefined, 1 << 30);
  try {
    const startFailed = failedStart(write);
    const onFailure = (failure: unknown) => {
      end.onFailedStart();
      startFailed(failure);
    };
    try {
      server = await open(options, host, write, { onLost: end.onLost, onFailure });
    } catch (failure) {
      startFailed(failure);
      return 1;
    }
    try {
      write(readyEntry(server));
      const database = endings(server, stop);
      opened(server);
      await stop.promise;
      await server.close({ graceMs: database.lost ? 0 : graceSeconds * 1000 });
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
function failedStart(write: Write) {
  let isTold = false;
  return (failure: unknown) => {
    if (!isTold) {
      const error = describe(failure, "The server could not start");
      write({ level: "error", msg: "start-up failed", error });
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
function readyEntry({ runs, healthPort, apiPort, asksForToken }: ServedTasks) {
  return { level: "info", msg: "ready", runs: runs.status, healthPort, apiPort, asksForToken };
}
