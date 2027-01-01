import { type RefObject, useEffect } from "react";

import { commandOf } from "../../saved/command.js";
import { createStore } from "../../saved/store.js";

/** What takes the focus once a publication is over and its dialog has closed, until it has. */
export type FocusTarget = "title" | "refusal";

const { store, set } = createStore<FocusTarget | undefined>(undefined);

export const wantFocus = set;

/** For a button that goes as it is pressed: the title takes the focus, which the page would lose with the button. */
export const fromTitle = (work: () => unknown) => () => {
  wantFocus("title");
  void work();
};

/** Put the focus on `element` once a publication that wants it on `target` has let the page go. */
export function useFlightFocus(target: FocusTarget, element: RefObject<HTMLElement | null>) {
  const wanted = store.useSnapshot();
  const publishing = commandOf("publish").useSnapshot();
  const isWanted = wanted === target && publishing === "idle";
  useEffect(() => {
    if (isWanted) {
      element.current?.focus();
      wantFocus(undefined);
    }
  }, [isWanted]);
}
