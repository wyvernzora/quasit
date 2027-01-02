import { type ReactNode, useEffect } from "react";

import { cn } from "../components/ui/utils.js";
import { useIsPending } from "../saved/pending.js";
import { useChangedTasks } from "../version/changed-tasks.js";

import { guardLeave } from "./leave-guard.js";

/**
 * The rounded container that holds the screen in view and scrolls on its own. While the draft has changes a dashed
 * violet rule runs along its top edge, the console's mark of a draft on a frame whose header sits on the dark
 * surround. Its screens lay themselves out by its width, which the sidebar changes too. While something typed is not
 * saved, closing the page asks first. No change of the draft or of what is live makes a screen anew, since somebody can
 * be typing in it.
 */
export function ConsoleMain({ children }: { readonly children: ReactNode }) {
  const isPending = useIsPending();
  const changed = useChangedTasks().value;
  useEffect(() => {
    guardLeave(isPending);
  }, [isPending]);
  return (
    <main
      className={cn(
        "@container min-h-0 flex-1 overflow-auto rounded-[14px] bg-page dark:border",
        changed !== undefined &&
          changed > 0 &&
          "border-t-2 border-t-draft [border-top-style:dashed] dark:border-t-2 dark:[border-top-style:dashed]",
      )}
    >
      {children}
    </main>
  );
}
