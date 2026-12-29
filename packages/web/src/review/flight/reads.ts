import type { DraftRead } from "../../draft/server.js";
import { readDraftNow } from "../../draft/store.js";
import { shortCommit } from "../../runs/words.js";
import type { CommitAnswer } from "../../version/commit.js";
import { readPublished } from "../../version/published.js";

import { type Dialog, enter, flightState } from "./store.js";

interface Failure {
  readonly error: string;
}

type Button = "again" | "close";

/** Show the dialog that `of` makes of its buttons, and settle on the first pressed; `again` turns them off. */
export const pressed = (of: (press: (button: Button) => () => void) => Dialog) =>
  new Promise<Button>(resolve => {
    const press = (button: Button) => () => {
      if ("reading" in open && button === "again") {
        enter({ dialog: { ...open, reading: true } });
      }
      resolve(button);
    };
    const open = of(press);
    enter({ dialog: open });
  });

const failed = (answer: object | string): answer is Failure => typeof answer === "object" && "error" in answer;

/** Read `what` until it is read, the dialog saying what is `known` and why it could not be while a read has failed. */
async function insist<T extends object | string>(known: string, what: string, read: () => Promise<T | Failure>) {
  const { dialog } = flightState();
  for (;;) {
    const answer: T | Failure = await read();
    if (!failed(answer)) {
      if (dialog !== flightState().dialog) {
        enter({ ...(dialog && { dialog }) });
      }
      return answer;
    }
    const { error } = answer;
    await pressed(press => ({ kind: "unread", known, what, error, reading: false, again: press("again") }));
  }
}

/** The draft as the server has it now, which the page then shows. */
export const draftNow = (known: string) => insist<DraftRead | "off">(known, "The draft", readDraftNow);

/** Show the commit the server runs now, or one it is known to run. */
export const commitNow = (known: string, read: () => Promise<CommitAnswer | Failure> = readPublished) =>
  insist<CommitAnswer>(known, "The deployed commit", read);

/** What is known of a publish or a rebase while what it changed is not read. */
export const known = {
  published: (commit: string) => "The draft was published as " + shortCommit(commit) + ".",
  publishRefused: "The server refused to publish.",
  publishLost: "The server did not confirm the publish, so it is not known whether the draft was published.",
  rebased: "The draft was rebased.",
  rebaseRefused: "The server refused to rebase.",
  rebaseLost: "The server did not confirm the rebase.",
} as const;
