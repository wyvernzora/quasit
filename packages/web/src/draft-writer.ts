import { laid, sameFiles, type Unsent } from "./draft-overlay.js";
import { writeFailure } from "./draft-words.js";
import { type DraftBase, isConflict, readDraft, writeDraft } from "./server-drafts.js";

const none: DraftBase = { version: 0, overlay: new Map() };

/**
 * The page's writes to the draft, as last read or answered, of the changes made since: `delayMs` after typing pauses,
 * one at a time, each the whole file set with the version last answered, none while nothing
 * differs. A `409` reads the draft again, lays the unsent changes over it and writes once more, a second in a row
 * failing; a draft gone meanwhile is made again with the unsent changes alone. A failure keeps the changes and sends
 * nothing until the next change or `retry`. `changed` hears of each change to what the writer holds, `answered` of
 * each draft the server answered with, `recreated` when a write made it again.
 */
export function draftWriter(changed: () => void, answered: (recreated: boolean) => void, delayMs = 1000) {
  let base = none;
  const unsent = new Map<string, Unsent>();
  let [sending, due, conflicted, recreating] = [false, false, false, false];
  let failure: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const overlay = () => laid(base.overlay, unsent);
  const idle = () => !sending && unsent.size === 0;
  const fail = (error: unknown) => {
    clearTimeout(timer);
    [failure, sending, due, conflicted, recreating] = [writeFailure(error), false, false, false, false];
    changed();
  };
  const drop = () => {
    unsent.clear();
    [failure, conflicted, recreating] = [undefined, false, false];
  };
  const reread = () => {
    conflicted = true;
    readDraft().then(read => {
      if (read === "off") {
        fail(read);
        return;
      }
      [base, recreating, sending] = [read, read.version === 0, false];
      answered(false);
      send();
    }, fail);
  };
  const send = () => {
    clearTimeout(timer);
    due ||= sending;
    if (sending) return;
    const [files, sent] = [overlay(), new Map(unsent)];
    if (sameFiles(files, base.overlay)) drop();
    else [sending, due, failure] = [true, false, undefined];
    changed();
    if (!sending) return;
    writeDraft(base.version, files).then(
      version => {
        base = { version, overlay: files };
        for (const [path, entry] of sent) if (unsent.get(path) === entry) unsent.delete(path);
        const again = recreating;
        [sending, conflicted, recreating] = [false, false, false];
        answered(again);
        changed();
        if (due) send();
      },
      (error: unknown) => {
        if (isConflict(error) && !conflicted) reread();
        else fail(error);
      },
    );
  };
  return {
    /** Whether anything is not stored, a pause pending, a write in flight or a failure; why the last write failed. */
    state: () => ({ saving: !idle(), failure, version: base.version }),
    /** The draft's files as this page has them: as last read or answered, with the unsent changes over them. */
    overlay,
    /** A change to the file at `path`, written once typing pauses; a text equal to Published's takes it out. */
    type: (path: string, text: string, published: string | undefined) => {
      unsent.set(path, { text: text === published ? undefined : text });
      clearTimeout(timer);
      if (!sending && sameFiles(overlay(), base.overlay)) drop();
      else timer = setTimeout(send, delayMs);
      changed();
    },
    /** Send what is unsent now, as after a failure. */
    retry: send,
    /** Take the draft as read when nothing is unsent; settles whether it was taken. */
    take: (read: DraftBase) => {
      const taken = idle();
      if (taken) base = read;
      return taken;
    },
  };
}
