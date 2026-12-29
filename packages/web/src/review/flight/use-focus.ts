import { type RefObject, useEffect } from "react";

import { focused, type FocusTarget, useFlight } from "./store.js";

/** Put the focus on `element` once a publish that wants it on `target` has let the page go. */
export function useFlightFocus(target: FocusTarget, element: RefObject<HTMLElement | null>) {
  const { focus, dialog } = useFlight();
  const wanted = focus === target && dialog === undefined;
  useEffect(() => {
    if (wanted) {
      element.current?.focus();
      focused();
    }
  }, [wanted]);
}
