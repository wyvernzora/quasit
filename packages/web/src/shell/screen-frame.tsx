import { Fragment, type ReactNode, useEffect } from "react";

import { cn } from "../components/ui/utils.js";
import { asksBeforeLeaving, loadDraft, useDraftState } from "../draft/store.js";
import { readPublished, usePublished } from "../version/published.js";

import { guardLeave } from "./leave-guard.js";

/**
 * The rounded container that holds the screen in view and scrolls on its own. While the draft has changes a dashed
 * violet rule runs along its top edge, the console's mark of a draft on a frame whose header sits on the dark
 * surround. The draft and the commit the server runs are read when the page loads, and while a change typed or reverted
 * is not stored, closing the page asks first. Once another commit is shown every screen is made anew, so that what each
 * read of Published at the commit before is read again.
 */
export function ConsoleMain({ children }: { readonly children: ReactNode }) {
  const draft = useDraftState();
  const { round } = usePublished();
  const ask = asksBeforeLeaving(draft);
  useEffect(() => {
    void readPublished();
    void loadDraft();
  }, []);
  useEffect(() => {
    guardLeave(ask);
  }, [ask]);
  return (
    <main
      className={cn(
        "min-h-0 flex-1 overflow-auto rounded-[14px] bg-page dark:border",
        draft.files.size > 0 &&
          "border-t-2 border-t-draft [border-top-style:dashed] dark:border-t-2 dark:[border-top-style:dashed]",
      )}
    >
      <Fragment key={round}>{children}</Fragment>
    </main>
  );
}
