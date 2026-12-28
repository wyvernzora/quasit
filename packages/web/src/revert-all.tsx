import { useRef, useState } from "react";

import { ConsoleButton } from "./console-button.js";
import { revertAll } from "./draft-store.js";
import { revertAllWords } from "./draft-words.js";
import { RevertConfirm } from "./revert-confirm.js";
import { useSay } from "./toast.js";

interface Props {
  /** How many files the draft changes, and how many tasks own any. */
  readonly count: number;
  readonly tasks: number;
  readonly close: () => void;
}

/**
 * The header menu's Revert all changes…: it asks first, then closes the menu and empties the draft as it is read, every
 * change another window stored meanwhile included, and says so once that is stored. Cancel puts focus back on it.
 */
export function RevertAll({ count, tasks, close }: Props) {
  const [asking, setAsking] = useState(false);
  const cancelled = useRef(false);
  const say = useSay();
  const words = revertAllWords(count, tasks);
  if (asking)
    return (
      <RevertConfirm
        words={words}
        label="Revert all"
        className="mt-1"
        onConfirm={() => {
          revertAll(() => {
            say(words.done);
          });
          close();
        }}
        onCancel={() => {
          cancelled.current = true;
          setAsking(false);
        }}
      />
    );
  return (
    <div className="mt-1 border-t border-hairline px-1 pt-2 pb-0.5">
      <ConsoleButton
        ref={button => {
          if (cancelled.current) button?.focus();
          cancelled.current = false;
        }}
        role="menuitem"
        small
        onClick={() => {
          setAsking(true);
        }}
      >
        Revert all changes…
      </ConsoleButton>
    </div>
  );
}
