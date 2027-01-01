import type { ListSavedRunsParams } from "@quasit/api/internal";

import { describe } from "../api/client.js";

import { type Found, nothingYet, readAgain, readOlder } from "./pages.js";

/** A list as far as it was read. */
export interface Listed {
  readonly found?: Found;
  /** Why it could not be read on, or again. */
  readonly error?: string;
  /** Older runs are being looked at. */
  readonly isLooking?: boolean;
}

/** Act once, after `ms` or as soon as the page is looked at then. Answers what calls it off. */
function later(ms: number, act: () => void) {
  const timer = setInterval(() => {
    if (document.visibilityState === "visible") {
      clearInterval(timer);
      act();
    }
  }, ms);
  return () => {
    clearInterval(timer);
  };
}

/**
 * Reads one list, one read at a time, and tells `publish` of it. Once `follow` is called it reads the list, then again
 * `ms` after each read has ended, or only once with `ms` 0, until what that answers is called. What was found stays for
 * the next who follows.
 */
export class RunReader {
  readonly #query: ListSavedRunsParams;
  readonly #publish: (listed: Listed) => void;
  #found: Found | undefined;
  #intervalMs = 0;
  #isLookingBack = false;
  #stop: () => void = () => undefined;

  constructor(query: ListSavedRunsParams, publish: (listed: Listed) => void) {
    this.#query = query;
    this.#publish = publish;
  }

  follow(ms: number) {
    this.#intervalMs = ms;
    if (ms > 0 || !this.#found) {
      void this.#read(false);
    }
    return () => {
      this.#stop();
      this.#isLookingBack = false;
    };
  }

  /** Look at older runs, unless that is under way. */
  readBack() {
    if (!this.#isLookingBack) {
      void this.#read(true);
    }
  }

  async #read(isBack: boolean) {
    this.#stop();
    const end = new AbortController();
    this.#stop = () => {
      end.abort();
    };
    this.#isLookingBack = isBack || !this.#found;
    if (isBack && this.#found) {
      this.#publish({ found: this.#found, isLooking: true });
    }
    const failure = await this.#look(end.signal).then(() => undefined, describe);
    if (end.signal.aborted) {
      return;
    }
    this.#isLookingBack = false;
    this.#publish({ ...(this.#found && { found: this.#found }), ...(failure !== undefined && { error: failure }) });
    if (this.#intervalMs > 0) {
      this.#stop = later(this.#intervalMs, () => void this.#read(false));
    }
  }

  async #look(signal: AbortSignal) {
    const asked = { query: this.#query, signal };
    const found = this.#found;
    const isBack = this.#isLookingBack || !found;
    for await (const answer of isBack ? readOlder(asked, found ?? nothingYet) : [readAgain(asked, found)]) {
      this.#found = answer;
      this.#publish({ found: answer, isLooking: isBack });
    }
  }
}
