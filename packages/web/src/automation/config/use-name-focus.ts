import { useEffect, useRef } from "react";

import { fieldId } from "../../controls/field-id.js";

/**
 * Focuses the Name field of a new automation once for each page `opened`, as soon as its form is `ready` to be typed
 * in, unless the person has moved the focus to another control since the page opened.
 */
export function useNameFocus(opened: string, ready: boolean) {
  const before = useRef<Element | null>(undefined);
  useEffect(() => {
    before.current = document.activeElement;
  }, [opened]);
  useEffect(() => {
    if (before.current === undefined || !ready) {
      return;
    }
    // Opening the page can start a read of the settings, which disables the form in this same turn.
    const timer = setTimeout(() => {
      if ([before.current, document.body].includes(document.activeElement)) {
        document.getElementById(fieldId("name"))?.focus();
      }
      before.current = undefined;
    });
    return () => {
      clearTimeout(timer);
    };
  }, [opened, ready]);
}
