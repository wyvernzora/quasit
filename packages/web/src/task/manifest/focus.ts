import type { FocusEvent } from "react";

/** Whether a field that lost the focus gets it back with the window's, which went to another window or browser tab. */
export const leftWithWindow = ({ target }: FocusEvent) => document.activeElement === target;
