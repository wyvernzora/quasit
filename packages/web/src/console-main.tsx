import { type ReactNode, useEffect } from "react";

import { cn } from "./components/ui/utils.js";
import { asksBeforeLeaving, loadDraft, onNotice, useDraftState } from "./draft-store.js";
import { guardLeave } from "./leave-guard.js";
import { useSay } from "./toast.js";

/**
 * The rounded container that holds the screen in view and scrolls on its own. While the draft has changes a dashed
 * violet rule runs along its top edge, the console's mark of a draft on a frame whose header sits on the dark
 * surround. The draft is read when the page loads, its own news said in the toast, and while a change typed or reverted
 * is not stored, closing the page asks first.
 */
export function ConsoleMain({ children }: { readonly children: ReactNode }) {
  const draft = useDraftState();
  const ask = asksBeforeLeaving(draft);
  const say = useSay();
  useEffect(() => {
    onNotice(text => {
      say(text, "draft");
    });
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
      {children}
    </main>
  );
}
