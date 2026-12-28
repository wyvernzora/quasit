import type { DraftFiles } from "./server.js";
import type { Revert } from "./overlay.js";

/** The page's texts by path, none taking a path out of the draft. */
type Texts = Map<string, string | undefined>;

/** Settle each text a write carried that the page has not typed over since. */
export function settleCarried(carried: ReadonlyMap<string, string | undefined>, touched: Texts) {
  for (const [path, text] of carried) {
    if (touched.get(path) === text) {
      touched.delete(path);
    }
  }
}

/** Take every text `revert` takes out of the draft's `files` out of the page's texts, and out of a write's. */
export function dropReverted(revert: Revert, files: DraftFiles, touched: Texts, carried: Texts) {
  for (const path of [...touched.keys()]) {
    if (revert(path, files)) {
      touched.delete(path);
      carried.delete(path);
    }
  }
}
