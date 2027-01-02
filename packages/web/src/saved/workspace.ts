import { readWorkspace, type SavedWorkspace, type WorkspaceHeads } from "@quasit/api/internal";

import { describe, via } from "../api/client.js";

import { createStore, type Read, type Store } from "./store.js";

const pollMs = 5_000;
/** While the check that follows a save goes on, so that its end is soon seen. */
const checkPollMs = 1_000;
/** A window for commands closes an hour after it was read. */
const freshMs = 30 * 60_000;

interface Answer {
  readonly value: SavedWorkspace;
  readonly request: number;
  readonly askedAt: number;
}

let held: Answer | undefined;
let requests = 0;
let isPolled = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const drops = new Set<() => void>();
const returns = new Set<() => void>();

const { store, set } = createStore<Read<SavedWorkspace>>({}, () => {
  isPolled = true;
  void refreshWorkspace();
  return () => {
    isPolled = false;
    clearTimeout(timer);
  };
});

/** What is selected now, by the one poll of the page, which goes on while somebody listens and the page is visible. */
export const workspace: Store<Read<SavedWorkspace>> = store;

/** Have `drop` called when the server tells of another installation or was restored: nothing kept until then holds. */
export function onAnotherHistory(drop: () => void) {
  drops.add(drop);
}

/** Have `ask` called once the workspace could not be read for a time and now is, from the server that it was read from. */
export function onServerBack(ask: () => void) {
  returns.add(ask);
}

const isSameHistory = (one: WorkspaceHeads, other: WorkspaceHeads) =>
  one.installationId === other.installationId && one.restoreEpoch === other.restoreEpoch;

export const isOfNow = (heads: WorkspaceHeads) => held !== undefined && isSameHistory(heads, held.value.heads);

/** Answers of two histories have no order but that in which they were asked for. */
function isNewer(next: Answer, previous: Answer) {
  const { heads } = next.value;
  const { heads: seen } = previous.value;
  if (!isSameHistory(heads, seen) || heads.visibleSeq === seen.visibleSeq) {
    return next.request > previous.request;
  }
  return BigInt(heads.visibleSeq) > BigInt(seen.visibleSeq);
}

function callAll(listeners: ReadonlySet<() => void>) {
  for (const listener of listeners) {
    listener();
  }
}

function take(next: Answer) {
  const previous = held;
  if (previous && !isNewer(next, previous)) {
    return;
  }
  const isOther = previous !== undefined && !isSameHistory(next.value.heads, previous.value.heads);
  const isBack = store.snapshot().error !== undefined && !isOther;
  held = next;
  if (isOther) {
    callAll(drops);
  }
  set({ value: next.value });
  if (isBack) {
    callAll(returns);
  }
}

function schedule() {
  clearTimeout(timer);
  if (isPolled) {
    timer = setTimeout(poll, held?.value.draftCheck === "pending" ? checkPollMs : pollMs);
  }
}

function poll() {
  if (document.visibilityState === "visible") {
    void refreshWorkspace();
  } else {
    schedule();
  }
}

/** Read the workspace now. It never rejects: why it failed is in the snapshot. */
export async function refreshWorkspace() {
  requests += 1;
  const request = requests;
  const askedAt = Date.now();
  try {
    take({ value: await readWorkspace({ via }), request, askedAt });
  } catch (error) {
    if (request > (held?.request ?? 0)) {
      set({ ...store.snapshot(), error: describe(error) });
    }
  }
  schedule();
}

const isFresh = (answer: Answer | undefined) => answer !== undefined && Date.now() - answer.askedAt < freshMs;

/** The workspace with a window that is open for long enough, read again if need be. Rejects if it cannot be read. */
export async function freshWorkspace() {
  if (!isFresh(held)) {
    await refreshWorkspace();
  }
  if (!held || !isFresh(held)) {
    throw new Error(store.snapshot().error ?? "The workspace could not be read");
  }
  return held.value;
}
