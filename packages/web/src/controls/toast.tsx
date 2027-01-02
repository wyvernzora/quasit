import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";

import { cn } from "../components/ui/utils.js";

import { ConsoleButton } from "./button.js";
import { Icon } from "./icon.js";
import { toastTimer } from "./toast-timer.js";

/** What a toast reports: something that applied at once, with the bolt, a plain note, or news of the draft, in violet. */
export type ToastKind = "now" | "info" | "draft";

const Say = createContext<(text: string, kind?: ToastKind) => void>(() => undefined);

/** The function that shows a toast, replacing the one shown. */
export const useSay = () => useContext(Say);

/**
 * The page's toast: over the header, where the box for asking is, so that it covers no button of the screen. It is in
 * the colour of what applies at once, or a draft's violet, and closes by itself as `toastTimer` says, or when it is
 * dismissed or replaced. A hidden live region says each to a screen reader: each toast puts a new node there holding
 * its text, so the same text said again is read again, and the node stays after the toast closes, since emptying the
 * region could cut the reading short.
 */
export function ToastProvider({ children }: { readonly children: ReactNode }) {
  const [toast, setToast] = useState<{ readonly text: string; readonly kind: ToastKind }>();
  const [said, setSaid] = useState<{ readonly text: string; readonly times: number }>();
  const [timer] = useState(() =>
    toastTimer(() => {
      setToast(undefined);
    }),
  );
  // A request that outlives the provider may still call `say`, which must not start the timer again once it is gone.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      timer.closed();
    };
  }, []);
  const say = (text: string, kind: ToastKind = "now") => {
    if (!mounted.current) {
      return;
    }
    setToast({ text, kind });
    setSaid(previous => ({ text, times: (previous?.times ?? 0) + 1 }));
    timer.shown();
  };
  return (
    <Say.Provider value={say}>
      {children}
      {toast &&
        toastBox(toast, timer, () => {
          setToast(undefined);
          timer.closed();
        })}
      <div role="status" aria-live="polite" className="sr-only">
        {said && <span key={said.times}>{said.text}</span>}
      </div>
    </Say.Provider>
  );
}

/** The toast shown, held open while the pointer is over it or the focus inside it. */
function toastBox(
  toast: { readonly text: string; readonly kind: ToastKind },
  timer: ReturnType<typeof toastTimer>,
  onDismiss: () => void,
) {
  return (
    <div
      onPointerEnter={() => {
        timer.holdOpen("pointer", true);
      }}
      onPointerLeave={() => {
        timer.holdOpen("pointer", false);
      }}
      onFocus={() => {
        timer.holdOpen("focus", true);
      }}
      onBlur={() => {
        timer.holdOpen("focus", false);
      }}
      className={cn(
        "fixed top-1.5 right-3 z-50 flex w-max max-w-[calc(100vw-84px)] items-center border border-field gap-2.5 rounded-lg bg-now py-1.5 pr-2 pl-3.5 text-[13px] leading-[1.3] lg:right-[152px] lg:max-w-[min(720px,calc(100vw-630px))] text-now-foreground shadow-[0_10px_24px_rgba(20,23,28,.3)]",
        toast.kind === "draft" && "bg-draft-ink",
      )}
    >
      <Icon name={toast.kind} />
      <span className="[overflow-wrap:anywhere]">{toast.text}</span>
      <ConsoleButton
        small
        aria-label="Dismiss"
        className="border-field bg-transparent text-now-foreground hover:bg-transparent focus-visible:border-field"
        onClick={onDismiss}
      >
        <Icon name="x" />
      </ConsoleButton>
    </div>
  );
}
