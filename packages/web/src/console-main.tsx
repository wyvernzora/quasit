import { type ReactNode, useEffect } from "react";

import { loadDraft, onNotice, useDraftState } from "./draft-store.js";
import { guardLeave } from "./leave-guard.js";
import { useSay } from "./toast.js";

/**
 * The rounded container that holds the screen in view and scrolls on its own. The draft is read when the page loads,
 * its own news said in the toast, and while a change typed into it is not stored, closing the page asks first.
 */
export function ConsoleMain({ children }: { readonly children: ReactNode }) {
  const { saving } = useDraftState();
  const say = useSay();
  useEffect(() => {
    onNotice(text => {
      say(text, "draft");
    });
    void loadDraft();
  }, []);
  useEffect(() => {
    guardLeave(saving);
  }, [saving]);
  return <main className="min-h-0 flex-1 overflow-auto rounded-[14px] bg-page dark:border">{children}</main>;
}
