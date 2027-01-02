import type { jsonLines } from "./json-lines.js";
import type { ServedTasks } from "./saved.js";

type Closing = Pick<ServedTasks, "close">;

export type Signal = "SIGTERM" | "SIGINT";

/**
 * Act on signals in order once the server is open, which `server` gives as soon as start-up has it. A signal during
 * start-up waits for it. The first signal drains, with `graceSeconds`, a second cancels what is still running, and each
 * resolves `stop`.
 */
export function signalReactor(
  write: ReturnType<typeof jsonLines>,
  graceSeconds: number,
  stop: { resolve(value: undefined): void },
  server: () => Closing | undefined,
) {
  const received: Signal[] = [];
  let handled = 0;
  function react(open: Closing) {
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
    const open = server();
    if (open) {
      react(open);
    }
  }
  return {
    onTerm: () => {
      onSignal("SIGTERM");
    },
    onInt: () => {
      onSignal("SIGINT");
    },
    /** Act on the signals received so far over `open`. Each one after is acted on over the server `server` gives. */
    opened: (open: Closing) => {
      react(open);
    },
  };
}
