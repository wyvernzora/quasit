import { layTexts, type Revert } from "./overlay.js";
import { dropReverted } from "./texts.js";
import { type DraftBase, writeDraft } from "./server.js";
import { off, overlayOf, pending, pump, type WriterOptions, type WriterState, writerState } from "./write-state.js";

/** What the writer heard from the server: the draft it answered a write with, or that it keeps none. */
export type News = DraftBase | "off";

/** Keep `text` for `path`, none taking it out, and write it once typing pauses. */
function typeText(state: WriterState, options: WriterOptions, path: string, text: string | undefined) {
  const { changed } = options;
  state.touched.set(path, text);
  if (!state.sending) {
    clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      pump(state, options);
    }, options.delayMs);
  }
  changed();
}

/**
 * Write `texts` over the draft known, once and whatever the answer, then what was typed or reverted meanwhile. Never
 * beside a write in flight, which rejects.
 */
async function writeOnce(state: WriterState, options: WriterOptions, texts: ReadonlyMap<string, string | undefined>) {
  if (state.sending) {
    throw new Error("The draft is being saved");
  }
  state.sending = true;
  options.changed();
  try {
    state.base = await writeDraft(state.base.version, layTexts(state.base.overlay, texts));
    options.heard(state.base);
  } finally {
    state.sending = false;
    pump(state, options);
    options.changed();
  }
}

/** Take the reverted texts out of those to write, and write the revert after any in flight. */
function revertWith(state: WriterState, options: WriterOptions, revert: Revert, done: () => void) {
  const { changed } = options;
  const files = overlayOf(state);
  dropReverted(revert, files, state.touched, state.carried);
  state.reverts = [...state.reverts, { revert, done }];
  changed();
  pump(state, options);
}

/** Take the draft as read, unless something is pending, or keep none of it on a server that keeps none. */
function take(state: WriterState, options: WriterOptions, read: DraftBase | "off") {
  const { changed } = options;
  if (read === "off") {
    off(state, options);
    changed();
  } else if (!pending(state)) {
    state.base = read;
  }
}

/**
 * The page's writes to the draft, one request at a time, `delayMs` after typing pauses or at once for a revert. A file
 * this page typed in is its own until a write that carried its current text is answered, as two editors on one
 * working tree hold their files, so nothing is judged stored from what the page last knew. A failure keeps everything
 * and sends nothing until the next change or `retry`. `changed` hears of each change, `heard` of each answer.
 */
export function draftWriter(changed: () => void, heard: (news: News) => void, delayMs = 1000) {
  const state = writerState();
  const options = { changed, heard, delayMs };
  return {
    /** The version known and the commit it is on; whether a text, a revert or a write is pending; why the last write failed; whether a revert waits. */
    state: () => ({
      version: state.base.version,
      base: state.base.base,
      saving: pending(state),
      failure: state.failure,
      reverting: state.reverts.length > 0,
    }),
    overlay: () => overlayOf(state),
    /** The files the server is known to hold, the same map until it answers with others. */
    stored: () => state.base.overlay,
    /** The page's text of the file at `path`, written once typing pauses; a text equal to Published's takes it out. */
    type: (path: string, text: string, published: string | undefined) => {
      typeText(state, options, path, text === published ? undefined : text);
    },
    /** Write `texts` into the draft as it is known, in one request; a refusal rejects and leaves nothing to write. */
    write: (texts: ReadonlyMap<string, string | undefined>) => writeOnce(state, options, texts),
    /**
     * Revert what `revert` takes out of the draft as it is read, with every text still to write, then `done`. A write in
     * flight no longer carries the texts it covers, so its retry does not store them and its answer settles none typed after.
     */
    revert: (revert: Revert, done: () => void) => {
      revertWith(state, options, revert, done);
    },
    retry: () => {
      pump(state, options);
    },
    /** Take the draft as read, unless something is pending; a server that keeps no draft leaves nothing. */
    take: (read: DraftBase | "off") => {
      take(state, options, read);
    },
  };
}
