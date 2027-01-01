import { readRunSource, type SavedTask } from "@quasit/api/internal";

import { describe, via } from "../api/client.js";
import { createStore, type Read, type Store } from "../saved/store.js";

interface Source extends Store<Read<SavedTask>> {
  /** Ask again for what could not be read. */
  readonly read: () => void;
}

/** A task as the run was carried out with it, read with the first listener, one request at a time, and never again. */
function readSource(runId: string, taskId: string): Source {
  const { store, set } = createStore<Read<SavedTask>>({}, () => {
    if (!store.snapshot().value) {
      read();
    }
    return () => undefined;
  });
  let isReading = false;
  const settle = (outcome: Read<SavedTask>) => {
    isReading = false;
    set(outcome);
  };
  const read = () => {
    if (isReading) {
      return;
    }
    isReading = true;
    set({});
    readRunSource(encodeURIComponent(runId), encodeURIComponent(taskId), { via }).then(
      value => {
        settle({ value });
      },
      (error: unknown) => {
        settle({ error: describe(error) });
      },
    );
  };
  return { ...store, read };
}

/** Those of the run that is open, by task ID. */
let opened: { readonly runId: string; readonly sources: Map<string, Source> } | undefined;

export function sourceOf(runId: string, taskId: string): Source {
  if (opened?.runId !== runId) {
    opened = { runId, sources: new Map() };
  }
  const source = opened.sources.get(taskId) ?? readSource(runId, taskId);
  opened.sources.set(taskId, source);
  return source;
}
