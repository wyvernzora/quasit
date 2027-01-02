import { describe } from "../api/client.js";
import { createStore, type Read, type Store } from "../saved/store.js";
import { onAnotherHistory, workspace } from "../saved/workspace.js";

const minute = 60_000;

export interface EachMinute<Value> extends Store<Read<Value>> {
  readonly refresh: () => void;
}

/**
 * What is read as somebody begins to listen and then each minute, while the page is visible. The poll of the workspace
 * is the clock. A read that fails leaves what was read before, and `refresh` makes it due at once unless a read goes on:
 * on a hidden page that is with the first poll once it is shown.
 */
export function readEachMinute<Value>(load: () => Promise<Value>): EachMinute<Value> {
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

  function readIfDue() {
    const isDue = performance.now() - askedAt >= minute;
    if (reading || !isDue || document.visibilityState !== "visible") {
      return;
    }
    askedAt = performance.now();
    const asked = load().then(
      value => ({ value }),
      (error: unknown) => ({ ...store.snapshot(), error: describe(error) }),
    );
    reading = asked;
    void asked.then(next => {
      if (reading === asked) {
        reading = undefined;
        set(next);
      }
    });
  }

  function refresh() {
    if (!reading) {
      askedAt = -Infinity;
      readIfDue();
    }
  }
  return { ...store, refresh };
}
