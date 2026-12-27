import type { TickContext } from "./trigger-run.js";
import { triggerTick } from "./trigger-tick.js";
import type { PolledTrigger } from "./triggers.js";

/**
 * Poll at start and then every interval, measured between tick starts. Missed ticks are not replayed. The first tick
 * waits for a zero-delay timer, so a caller that stops the scheduler in the turn that started it polls nothing. `next`
 * is when the pending timer is due, in milliseconds since the Unix epoch: the start until the first tick, and then the
 * last tick plus the interval, which is when the interval timer, re-armed at each tick, fires next. A Node timer counts
 * on a monotonic clock, which does not follow a step of the wall clock, so that time is kept on the monotonic clock and
 * read against the wall clock when asked.
 */
export function startPolling(trigger: PolledTrigger, context: TickContext) {
  const { timer: tick } = triggerTick(trigger, context);
  let interval: NodeJS.Timeout | undefined;
  let next = performance.now();
  const due = () => {
    next = performance.now() + trigger.everyMs;
    tick();
  };
  const start = setTimeout(() => {
    due();
    interval = setInterval(due, trigger.everyMs);
  }, 0);
  return {
    next: () => Math.round(Date.now() + next - performance.now()),
    stop: () => {
      clearTimeout(start);
      clearInterval(interval);
    },
  };
}
