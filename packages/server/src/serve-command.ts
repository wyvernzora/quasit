import { openServer } from "./open-server.js";
import { parse, usage } from "./serve-arguments.js";
import type { Server, ServerHost } from "./server-host.js";
import { describe } from "./stages.js";

type Signal = "SIGTERM" | "SIGINT";

export interface ServeHost extends Omit<
  ServerHost,
  "workspace" | "state" | "healthPort" | "apiPort" | "triggers" | "log"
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
  // A host may pass an asynchronous writer, whose promise can reject.
  const print: (line: string) => unknown = log;
  const write = (entry: Record<string, unknown>) => {
    try {
      void Promise.resolve(print(JSON.stringify(entry))).catch(() => undefined);
    } catch {
      // A line that cannot be written is dropped. It must not change what the server does.
    }
  };
  const stop = Promise.withResolvers<undefined>();
  const received: Signal[] = [];
  let handled = 0;
  let server: Server | undefined;
  // Act on signals in order once the server is open. A signal during start-up waits for it.
  function react(open: Server) {
    for (; handled < Math.min(received.length, 2); handled++) {
      const signal = received[handled];
      const graceMs = handled ? 0 : graceSeconds * 1000;
      write({ level: "info", msg: handled ? "cancelling" : "stopping", signal, ...(!handled && { graceSeconds }) });
      void open.close({ graceMs }).catch(() => undefined);
      stop.resolve(undefined);
    }
  }
  function onSignal(signal: Signal) {
    received.push(signal);
    if (server) react(server);
  }
  const onTerm = () => {
    onSignal("SIGTERM");
  };
  const onInt = () => {
    onSignal("SIGINT");
  };
  host.signals.on("SIGTERM", onTerm);
  host.signals.on("SIGINT", onInt);
  // A signal listener does not keep Node running, so hold the event loop until shutdown ends.
  const hold = setInterval(() => undefined, 1 << 30);
  try {
    try {
      server = await openServer({ workspace, ...settings, env: host.env, inference: host.inference, log: write });
    } catch (failure) {
      write({
        level: "error",
        msg: "start-up failed",
        workspace,
        error: describe(failure, "The server could not start"),
      });
      return 1;
    }
    try {
      // A listener that is not asked for has an undefined port, which is left out of the line.
      const { tasks, triggers, healthPort, apiPort } = server;
      write({ level: "info", msg: "ready", workspace, tasks, triggers, healthPort, apiPort });
      react(server);
      await stop.promise;
      try {
        await server.close({ graceMs: graceSeconds * 1000 });
      } catch (failure) {
        write({ level: "error", msg: "shutdown failed", error: describe(failure, "The server did not stop cleanly") });
        return 1;
      }
      write({ level: "info", msg: "stopped" });
      return 0;
    } finally {
      // After a drain this returns the settled shutdown. After an unexpected failure it cancels what is running.
      await server.close({ graceMs: 0 }).catch(() => undefined);
    }
  } finally {
    clearInterval(hold);
    host.signals.off("SIGTERM", onTerm);
    host.signals.off("SIGINT", onInt);
  }
}
