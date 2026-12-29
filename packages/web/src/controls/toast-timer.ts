/** How long a toast stays once nothing holds it open. */
export const toastMs = 8000;

/** What holds a toast open: the pointer over it, or the keyboard focus inside it. */
export type ToastHold = "pointer" | "focus";

/**
 * When a toast closes by itself: `ms` after it is shown, again from the start when another replaces it, never while
 * the pointer is over it or the focus is inside it, and a fresh `ms` once both have left. A toast that closed, by
 * itself or dismissed, holds nothing, since its element is gone before the pointer or the focus can leave it.
 */
export function toastTimer(close: () => void, ms = toastMs) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const holds = new Set<ToastHold>();
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const start = () => {
    stop();
    if (holds.size === 0) {
      timer = setTimeout(() => {
        timer = undefined;
        close();
      }, ms);
    }
  };
  return {
    /** A toast was shown, or replaced the one shown. */
    shown: start,
    /** The pointer or the focus came to the toast, `on`, or left it. */
    holdOpen: (by: ToastHold, on: boolean) => {
      if (on) {
        holds.add(by);
        stop();
      } else if (holds.delete(by)) {
        start();
      }
    },
    /** The toast is gone. */
    closed: () => {
      holds.clear();
      stop();
    },
  };
}
