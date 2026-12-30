import { type KeyboardEvent, type KeyboardEventHandler, type ReactNode, useRef } from "react";

import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";

/** What a picker is given to be closed with: Escape is heard by `onKeyDown`. */
export interface Closing {
  readonly close: () => void;
  readonly onKeyDown: KeyboardEventHandler;
}

interface Props {
  readonly text: string;
  /** The button's column of the grid. */
  readonly className: string;
  /** What stands before the button in its column. */
  readonly children?: ReactNode;
  readonly open: boolean;
  readonly onOpen: (open: boolean) => void;
  readonly picker: (closing: Closing) => ReactNode;
}

/** A button under a column of the overview's grid and the picker it opens below. Closed, the picker leaves the focus on it. */
export function Opener({ text, className, children, open, onOpen, picker }: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    onOpen(false);
    button.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (open && event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };
  return (
    <>
      <div className={cn("row-start-3 flex flex-wrap gap-1.5", className)}>
        {children}
        <ConsoleButton
          ref={button}
          small
          look="draft"
          aria-expanded={open}
          onKeyDown={onKeyDown}
          onClick={() => {
            onOpen(!open);
            // Not every browser focuses a button it clicks, and Escape is heard where the focus is.
            button.current?.focus();
          }}
        >
          <Icon name="draft" />
          {text}
        </ConsoleButton>
      </div>
      {open && picker({ close, onKeyDown })}
    </>
  );
}
