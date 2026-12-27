import { createContext, type ReactNode, useContext, useState } from "react";

import { ConsoleButton } from "./console-button.js";
import { Icon } from "./icon.js";

/** What a toast reports: something that applied at once, with the bolt, or a plain note. */
export type ToastKind = "now" | "info";

const Say = createContext<(text: string, kind?: ToastKind) => void>(() => undefined);

/** The function that shows a toast, replacing the one shown. */
export const useSay = () => useContext(Say);

/**
 * The page's toast, as the design draws it: one line at the bottom centre of the window over everything, in the colour
 * of what applies at once, that stays until it is dismissed or the next one replaces it. A hidden live region says
 * each to a screen reader.
 */
export function ToastProvider({ children }: { readonly children: ReactNode }) {
  const [toast, setToast] = useState<{ readonly text: string; readonly kind: ToastKind }>();
  const say = (text: string, kind: ToastKind = "now") => {
    setToast({ text, kind });
  };
  return (
    <Say.Provider value={say}>
      {children}
      {toast && (
        <div className="fixed bottom-[18px] left-1/2 z-50 flex max-w-[720px] -translate-x-1/2 items-center gap-2.5 rounded-lg bg-now py-2.5 pr-3 pl-3.5 text-now-foreground shadow-[0_10px_24px_rgba(20,23,28,.3)]">
          <Icon name={toast.kind} />
          <span>{toast.text}</span>
          <ConsoleButton
            small
            aria-label="Dismiss"
            className="border-field bg-transparent text-now-foreground hover:bg-transparent focus-visible:border-field"
            onClick={() => {
              setToast(undefined);
            }}
          >
            <Icon name="x" />
          </ConsoleButton>
        </div>
      )}
      <div role="status" aria-live="polite" className="sr-only">
        {toast?.text}
      </div>
    </Say.Provider>
  );
}
