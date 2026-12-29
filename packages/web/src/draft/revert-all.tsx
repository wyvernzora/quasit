import { type ComponentProps, type RefObject, useRef, useState } from "react";

import { ConsoleButton } from "../controls/button.js";
import { useSay } from "../controls/toast.js";

import { revertAll } from "./store.js";
import { revertAllWords } from "./words.js";
import { RevertConfirm } from "./revert-confirm.js";

interface Props {
  /** How many files the draft changes, and how many tasks own any when the tasks are read. */
  readonly count: number;
  readonly tasks: number | undefined;
  readonly close: () => void;
  /** Whether it stands in a panel, as a button of the panel's, instead of closing the header's menu. */
  readonly inPanel?: boolean;
}

/**
 * Revert all changes…, in the header's menu or a panel: it asks first, then calls `close` and empties the draft as it
 * is read, every change another window stored meanwhile included, and says so once that is stored. Cancel puts focus
 * back on it.
 */
export function RevertAll({ count, tasks, close, inPanel = false }: Props) {
  const [asking, setAsking] = useState(false);
  const cancelled = useRef(false);
  const say = useSay();
  const words = revertAllWords(count, tasks);
  if (asking) {
    return (
      <RevertConfirm
        words={words}
        label="Revert all"
        className={inPanel ? "basis-full" : "mt-1"}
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
  }
  const onAsk = () => {
    setAsking(true);
  };
  if (inPanel) {
    return askButton(cancelled, { look: "danger", onClick: onAsk });
  }
  return (
    <div className="mt-1 border-t border-hairline px-1 pt-2 pb-0.5">
      {askButton(cancelled, { role: "menuitem", small: true, onClick: onAsk })}
    </div>
  );
}

/** The button that asks, taking the focus back when the question was cancelled. */
function askButton(cancelled: RefObject<boolean>, props: ComponentProps<typeof ConsoleButton>) {
  return (
    <ConsoleButton
      ref={button => {
        if (cancelled.current) {
          button?.focus();
        }
        cancelled.current = false;
      }}
      {...props}
    >
      Revert all changes…
    </ConsoleButton>
  );
}
