import { layTexts } from "./overlay.js";
import { storeOnce } from "./request.js";
import { settleCarried } from "./texts.js";
import { revertFailure, writeFailure } from "./words.js";
import type { DraftBase, DraftFiles } from "./server.js";
import type { News } from "./writer.js";

const none: DraftBase = { version: 0, base: "", overlay: new Map() };

/** What a draft writer's functions share: the draft known, the page's texts, the reverts and the write's turn. */
export interface WriterState {
  base: DraftBase;
  readonly touched: Map<string, string | undefined>;
  carried: Map<string, string | undefined>;
  /** Whom to tell of each revert once it is stored. */
  reverts: (() => void)[];
  sending: boolean;
  failure: string | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
}

/** A writer's state before anything is typed. */
export const writerState = (): WriterState => ({
  base: none,
  touched: new Map<string, string | undefined>(),
  carried: new Map<string, string | undefined>(),
  reverts: [],
  sending: false,
  failure: undefined,
  timer: undefined,
});

/** Who hears of a writer's changes and answers, and how long typing pauses before a write. */
export interface WriterOptions {
  readonly changed: () => void;
  readonly heard: (news: News) => void;
  readonly delayMs: number;
}

/** What is left of the draft's files once these reverts are stored. */
const without = (files: DraftFiles, reverts: WriterState["reverts"]): DraftFiles =>
  reverts.length > 0 ? new Map() : files;

export const overlayOf = (state: WriterState) => layTexts(without(state.base.overlay, state.reverts), state.touched);

export const pending = (state: WriterState) => state.sending || state.touched.size > 0 || state.reverts.length > 0;

function fail(state: WriterState, { changed }: WriterOptions, error: unknown) {
  state.sending = false;
  state.failure = state.reverts.length > 0 ? revertFailure(error) : writeFailure(error);
  changed();
}

export function off(state: WriterState, { heard }: WriterOptions) {
  clearTimeout(state.timer);
  state.base = none;
  state.reverts = [];
  state.failure = undefined;
  state.touched.clear();
  heard("off");
}

export function pump(state: WriterState, options: WriterOptions): void {
  const { changed, heard } = options;
  clearTimeout(state.timer);
  if (state.sending || (state.reverts.length === 0 && state.touched.size === 0)) {
    return;
  }
  state.sending = true;
  state.failure = undefined;
  changed();
  const taken = state.reverts;
  state.carried = new Map(state.touched);
  storeOnce(files => layTexts(without(files, taken), state.carried), taken.length > 0 ? undefined : state.base).then(
    stored => {
      state.sending = false;
      if (stored === "off") {
        off(state, options);
      } else {
        state.reverts = state.reverts.slice(taken.length);
        for (const done of taken) {
          done();
        }
        settleCarried(state.carried, state.touched);
        state.base = stored.draft;
        heard(stored.draft);
        pump(state, options);
      }
      changed();
    },
    (error: unknown) => {
      fail(state, options, error);
    },
  );
}
