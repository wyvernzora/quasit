import { describe } from "../api/client.js";
import { createStore, type Read, type Store } from "../saved/store.js";
import { onAnotherHistory, workspace } from "../saved/workspace.js";

const minute = 60_000;
const isPageShown = () => document.visibilityState === "visible";

export interface EachMinute<Value> extends Store<Read<Value>> {
  readonly refresh: () => void;
  /**
   * The same after something was changed: a read that goes on may be of what was before, so its answer is dropped.
   * Answers whether it could be read and is shown, which it is not if this answer was dropped in turn.
   */
  readonly readAnew: () => Promise<boolean>;
}

/** What one read came to, with what was read `before` if it failed. */
const outcomeOf = <Value>(load: () => Promise<Value>, before: () => Read<Value>): Promise<Read<Value>> =>
  load().then(
    value => ({ value }),
    (error: unknown) => ({ ...before(), error: describe(error) }),
  );

type Judge<Value> = (value: Value) => boolean;

/** Whether this holds for what was read last. Of what could not be read since, nobody knows. */
const isKnown = <Value>({ value, error }: Read<Value>, judge?: Judge<Value>) =>
  value !== undefined && error === undefined && judge?.(value) === true;

/**
 * What is read as somebody begins to listen and then each minute, while the page is visible. The poll of the workspace
 * is the clock. A read that fails leaves what was read before, and `refresh` makes it due at once unless a read goes on:
 * on a hidden page that is with the first poll once it is shown. What `isPast` is read again with the next poll.
 */
export function readEachMinute<Value>(load: () => Promise<Value>, isPast?: Judge<Value>): EachMinute<Value> {
  let askedAt = -Infinity;
  let reading: Promise<Read<Value>> | undefined;
  const { store, set } = createStore<Read<Value>>({}, () => {
    const stop = workspace.subscribe(readIfDue);
    readIfDue();
    return stop;
  });
  onAnotherHistory(() => {
    askedAt = -Infinity;
    reading = undefined;
    set({});
  });

  async function read() {
    askedAt = performance.now();
    const asked = outcomeOf(load, store.snapshot);
    reading = asked;
    const next = await asked;
    if (reading !== asked) {
      return false;
    }
    reading = undefined;
    set(next);
    return next.error === undefined;
  }
  function readIfDue() {
    const isDue = performance.now() - askedAt >= minute || isKnown(store.snapshot(), isPast);
    if (!reading && isDue && isPageShown()) {
      void read();
    }
  }
  const refresh = () => void (reading ?? readAnew());
  async function readAnew() {
    askedAt = -Infinity;
    reading = undefined;
    return isPageShown() && read();
  }
  return { ...store, refresh, readAnew };
}
