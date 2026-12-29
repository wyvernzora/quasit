import * as api from "@quasit/api";

import { via } from "../../api/client.js";
import { draftState } from "../../draft/store.js";
import { publishedState } from "../../version/published.js";

import { mayStart, refused, type Shown } from "./publish.js";
import { commitNow, draftNow, known } from "./reads.js";
import { rebaseMoved, rebaseRefusal, rebaseUnconfirmed } from "./refusals.js";
import { settle, settleRefused } from "./settle.js";
import { enter } from "./store.js";
import { rebasedText } from "./words.js";

/**
 * Put the draft as it is now on the commit the page shows, merging nothing: its files stay as they are, over
 * Published's newer ones. The dialog opens before anything is awaited and holds the page still.
 */
export async function rebase(say: Shown["say"], hasCases: boolean) {
  const { version, files } = draftState();
  const base = publishedState().answer?.commit;
  if (!mayStart() || base === undefined) {
    return;
  }
  enter({ dialog: { kind: "rebasing" } });
  await api.writeDraft({ version, overlay: Object.fromEntries(files), base }, { via }).then(
    async () => {
      await draftNow(known.rebased);
      settle({ focus: "publish" });
      say(rebasedText(hasCases), "draft");
    },
    (error: unknown) => fail(error, version, base),
  );
}

/** Show why it was not rebased, over Published as it is now when that moved, or that nothing confirmed it. */
async function fail(error: unknown, version: number, base: string) {
  if (!refused(error)) {
    // Another version may be the rebase's own, so it is said of whatever the page shows by then.
    const draft = await draftNow(known.rebaseLost);
    const words = rebaseUnconfirmed;
    settleRefused({ draft, version, commit: base, title: "Rebase not confirmed", words, moved: words });
    return;
  }
  const commit = error.code === "stale" ? (await commitNow(known.rebaseRefused)).commit : base;
  const draft = await draftNow(known.rebaseRefused);
  const words = rebaseRefusal(error);
  settleRefused({ draft, version, commit, title: "Rebase refused", words, moved: rebaseMoved });
}
