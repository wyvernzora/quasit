const ask = (event: Event) => {
  event.preventDefault();
};

/**
 * Have the browser ask before the page closes or reloads while `saving`, as a change typed and not yet saved would be
 * lost; no listener otherwise, so that leaving is never asked about for nothing.
 */
export function guardLeave(saving: boolean, target: EventTarget = globalThis) {
  if (saving) {
    target.addEventListener("beforeunload", ask);
  } else {
    target.removeEventListener("beforeunload", ask);
  }
}
