import type { Rejection, SettingsChanged, SettingsChangeRequest } from "@quasit/api/internal";

import { ApiError } from "../../api/client.js";
import { changeSettings, commandOf, type Settled } from "../../saved/command.js";
import { type LiveSettings, settings } from "../../saved/settings.js";
import { createStore } from "../../saved/store.js";

type Change = Pick<SettingsChangeRequest, "intent" | "changes">;

/** `conflict`: what is changed is not as its editor saw it, so nothing was sent for it. */
export type EntryChanged = Settled<SettingsChanged | undefined> | { readonly state: "conflict" };

/** How often a change is sent again, since others can go on changing something else. */
const maxRepeats = 3;

const { store: underWay, set } = createStore<ReadonlySet<string>>(new Set());

/** Whether a change of this action goes on or waits for others. */
export const isChanging = (action: string) => underWay.snapshot().has(action);

/** The same for a component. */
export const useIsChanging = (action: string) => underWay.useSnapshot().has(action);

/** The code of why it was refused, if it was. */
function refusalOf(settled: Settled<unknown> | undefined) {
  if (settled?.state !== "refused" || !(settled.error instanceof ApiError)) {
    return undefined;
  }
  const { reason, rejections }: { reason?: string; rejections?: readonly Rejection[] } = settled.error.details;
  return reason ?? rejections?.[0]?.code;
}

/** Send a change, and have the settings read again by the time that it is told, as the command does after a refusal. */
async function send(action: string, now: LiveSettings, change: Change) {
  const settled = await changeSettings(action, now, change);
  if (settled?.state !== "refused") {
    await settings.refresh();
  }
  return settled;
}

/** A change that was asked for, and the settings as they were then. */
interface Asked {
  readonly action: string;
  readonly changeOf: (now: LiveSettings) => Change | undefined;
  readonly seen: LiveSettings | undefined;
  /** Whether others may have gone before it, since nobody knew what came of it. */
  readonly isPassed: () => boolean;
}

const placeOf = ({ heads }: LiveSettings) => heads.installationId + "/" + heads.restoreEpoch;

/** The settings to make a change from, or why it is made from none. */
function settingsFor({ seen }: Asked, isRepeated: boolean) {
  const { value: now, error } = settings.snapshot();
  if (!seen || !now || (isRepeated && error !== undefined)) {
    return new Error("The settings could not be read: " + (error ?? ""));
  }
  return placeOf(now) === placeOf(seen)
    ? now
    : new Error("The server was restored or is another one by now. Look at what it has, then try again.");
}

async function changed(asked: Asked, repeats = 0): Promise<EntryChanged | undefined> {
  const now = settingsFor(asked, repeats > 0);
  if (now instanceof Error) {
    return { state: "refused", error: now };
  }
  const change = asked.changeOf(now);
  if (!change) {
    return { state: "conflict" };
  }
  const settled = await send(asked.action, now, change);
  const refusal = refusalOf(settled);
  // What others passed is sent no more, as it would undo a later change where nobody can see that, as with a secret.
  if (refusal === "stale" && repeats < maxRepeats && !asked.isPassed()) {
    return changed(asked, repeats + 1);
  }
  // It is as it was to become, be it by an earlier command whose answer was lost.
  return refusal === "nothing_changed" ? { state: "completed", answer: undefined } : settled;
}

let lastTurn: Promise<unknown> = Promise.resolve();

/** A place behind the changes asked for before. It is over with `end`, or once nobody knows what came of the command. */
function takeTurn(action: string) {
  const before = lastTurn;
  const over = Promise.withResolvers<undefined>();
  lastTurn = over.promise;
  const command = commandOf(action);
  let isPassed = false;
  const stop = command.subscribe(() => {
    if (command.state() === "unknown") {
      isPassed = true;
      over.resolve(undefined);
    }
  });
  const end = () => {
    stop();
    over.resolve(undefined);
  };
  return { before, isPassed: () => isPassed, end };
}

/**
 * Change one entry of the live settings, and read them again. One change goes on at a time, in the order in which they
 * were asked for. `changeOf` makes it from the settings as they are then, or nothing if the entry is no more as its
 * editor saw it. Where only something else changed meanwhile, it is asked again and the change is sent as another
 * command. Answers nothing, as the command does, while one of this action goes on or once it is given up. What the
 * change needs is made by `first`, without which nothing is changed.
 */
export async function changeEntry(
  action: string,
  changeOf: Asked["changeOf"],
  first?: () => Promise<Settled<unknown> | undefined>,
): Promise<EntryChanged | undefined> {
  if (isChanging(action)) {
    return undefined;
  }
  set(new Set([...underWay.snapshot(), action]));
  const seen = settings.snapshot().value;
  const { before, isPassed, end } = takeTurn(action);
  try {
    await before;
    const made = await first?.();
    if (first && made?.state !== "completed") {
      return made;
    }
    return await changed({ action, changeOf, seen, isPassed });
  } finally {
    end();
    set(new Set([...underWay.snapshot()].filter(other => other !== action)));
  }
}
