import { readPublished } from "../version/published.js";

import { type DraftBase, type DraftFiles, isConflict, readDraft, writeDraft } from "./server.js";

/** The draft one operation left, as written, or `off`, kept by none. */
export type Stored = { readonly draft: DraftBase } | "off";

/** The draft as read, a read of the commit following it as any does, which nothing here waits for. */
const readFollowed = () =>
  readDraft().finally(() => {
    void readPublished();
  });

/**
 * One operation on the draft: `next` of the draft, written over its version, `known` standing for the first read. A
 * `409` reads the draft and does so once more; a second one throws, as does any other failure.
 */
export async function storeOnce(next: (files: DraftFiles) => DraftFiles, known?: DraftBase): Promise<Stored> {
  for (let again = false; ; again = true) {
    const read = !again && known ? known : await readFollowed();
    if (read === "off") {
      return "off";
    }
    const files = next(read.overlay);
    try {
      return { draft: await writeDraft(read.version, files) };
    } catch (error) {
      if (again || !isConflict(error)) {
        throw error;
      }
    }
  }
}
