import { createUsage } from "../usage.js";

import { onAgentEvent } from "./agent.js";
import type { Listeners, TurnHooks } from "./listeners.js";
import { replaceRequestHooks } from "./request.js";
import { onSessionEvent } from "./session.js";

/** Call the returned cleanup function in a finally block before the next prompt. */
export function installHooks(hooks: TurnHooks) {
  const { session, requests, turn, budget } = hooks;
  const { signal } = turn;
  const restoreSession = replaceRequestHooks(hooks);
  const usage = createUsage(turn);
  const observer = requests.observe(turn, budget, usage.report);
  const listeners: Listeners = { ...hooks, usage, observer };
  const unsubscribe = session.agent.subscribe(event => {
    onAgentEvent(listeners, event);
  });
  const unsubscribeSession = session.subscribe(event => {
    onSessionEvent(listeners, event);
  });
  const abort = () => {
    void session.abort();
  };
  signal.addEventListener("abort", abort, { once: true });
  function cleanup() {
    signal.removeEventListener("abort", abort);
    unsubscribe();
    unsubscribeSession();
    observer.restore();
    restoreSession();
  }
  return { cleanup, usage, observer };
}
