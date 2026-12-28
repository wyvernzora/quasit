import { type DraftBase, type DraftFiles, isConflict, readDraft, writeDraft } from "./server-drafts.js";

/** The draft one operation left: as written, and whether its write made it; or `off`, kept by none. */
export type Stored = { readonly draft: DraftBase; readonly created: boolean } | "off";

/**
 * One operation on the draft: `next` of the draft, written over its version, `known` standing for the first read. A
 * `409` reads the draft and does so once more; a second one throws, as does any other failure.
 */
export async function storeOnce(next: (files: DraftFiles) => DraftFiles, known?: DraftBase): Promise<Stored> {
  for (let again = false; ; again = true) {
    const read = !again && known ? known : await readDraft();
    if (read === "off") return "off";
    const files = next(read.overlay);
    try {
      const version = await writeDraft(read.version, files);
      return { draft: { version, overlay: files }, created: read.version === 0 };
    } catch (error) {
      if (again || !isConflict(error)) throw error;
    }
  }
}
