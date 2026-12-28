import { laid, type Revert, without } from "./draft-overlay.js";
import { storeOnce } from "./draft-request.js";
import { revertFailure, writeFailure } from "./draft-words.js";
import type { DraftBase } from "./server-drafts.js";

/** What the writer heard from the server: a draft it answered with, one a write made again, or that it keeps none. */
export type News = "answered" | "recreated" | "off";

const none: DraftBase = { version: 0, overlay: new Map() };

/**
 * The page's writes to the draft, one request at a time, `delayMs` after typing pauses or at once for a revert. A file
 * this page typed in is its own until a write that carried its current text is answered, as two editors on one
 * working tree hold their files, so nothing is judged stored from what the page last knew. A failure keeps everything
 * and sends nothing until the next change or `retry`. `changed` hears of each change, `heard` of each answer.
 */
export function draftWriter(changed: () => void, heard: (news: News) => void, delayMs = 1000) {
  let base = none;
  const touched = new Map<string, string | undefined>();
  let carried = new Map<string, string | undefined>();
  let reverts: { readonly revert: Revert; readonly done: () => void }[] = [];
  let sending = false;
  let [failure, timer]: [string | undefined, ReturnType<typeof setTimeout> | undefined] = [undefined, undefined];
  const overlay = () => laid(without(base.overlay, reverts), touched);
  const pending = () => sending || touched.size > 0 || reverts.length > 0;
  const fail = (error: unknown) => {
    sending = false;
    failure = reverts.length > 0 ? revertFailure(error) : writeFailure(error);
    changed();
  };
  const off = () => {
    clearTimeout(timer);
    [base, reverts, failure] = [none, [], undefined];
    touched.clear();
    heard("off");
  };
  const pump = (): void => {
    clearTimeout(timer);
    if (sending || (reverts.length === 0 && touched.size === 0)) return;
    [sending, failure] = [true, undefined];
    changed();
    const taken = reverts;
    carried = new Map(touched);
    storeOnce(files => laid(without(files, taken), carried), taken.length > 0 ? undefined : base).then(stored => {
      sending = false;
      if (stored === "off") off();
      else {
        reverts = reverts.slice(taken.length);
        for (const { done } of taken) done();
        for (const [path, text] of carried) if (touched.get(path) === text) touched.delete(path);
        const lost = stored.created && base.version > 0 && stored.draft.overlay.size > 0;
        base = stored.draft;
        heard(lost ? "recreated" : "answered");
        pump();
      }
      changed();
    }, fail);
  };
  return {
    /** Whether anything is pending, a text, a revert or a write; why the last write failed; whether a revert waits. */
    state: () => ({ saving: pending(), failure, reverting: reverts.length > 0 }),
    overlay,
    /** The page's text of the file at `path`, written once typing pauses; a text equal to Published's takes it out. */
    type: (path: string, text: string, published: string | undefined) => {
      touched.set(path, text === published ? undefined : text);
      if (!sending) {
        clearTimeout(timer);
        timer = setTimeout(pump, delayMs);
      }
      changed();
    },
    /**
     * Revert what `revert` takes out of the draft as it is read, with every text still to write, then `done`. A write in
     * flight no longer carries the texts it covers, so its retry does not store them and its answer settles none typed after.
     */
    revert: (revert: Revert, done: () => void) => {
      const files = overlay();
      for (const path of [...touched.keys()]) {
        if (revert(path, files)) {
          touched.delete(path);
          carried.delete(path);
        }
      }
      reverts = [...reverts, { revert, done }];
      changed();
      pump();
    },
    retry: pump,
    /** Take the draft as read, unless something is pending; a server that keeps no drafts leaves nothing. */
    take: (read: DraftBase | "off") => {
      if (read === "off") {
        off();
        changed();
      } else if (!pending()) base = read;
    },
  };
}
