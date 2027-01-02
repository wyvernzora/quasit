import { useEffect, useId, useRef } from "react";

import { commandOf } from "../../saved/command.js";

import { useIsChanging } from "./entry.js";
import { NotKnown } from "./not-known.js";
import { WaitingButton } from "./waiting-button.js";

interface Props {
  readonly title: string;
  readonly text: string;
  /** The button that goes on, in red where it takes something away. */
  readonly yes: string;
  readonly isRemoval?: boolean;
  readonly no: string;
  /** The command that it leads to. */
  readonly action: string;
  /** What may have been done where nobody knows what came of that, such as "daily-digest was switched". */
  readonly what: string;
  readonly onYes: () => void;
  readonly onNo: () => void;
}

/** Gives the focus to a button, again after an answer that took it along, and back once all is over. */
function useFocus(isUnknown: boolean) {
  const first = useRef<HTMLButtonElement>(null);
  const before = useRef<Element>(null);
  useEffect(() => {
    before.current ??= document.activeElement;
    first.current?.focus();
    return () => {
      // What it led to may have taken the focus by now, such as a field that is at fault.
      if (document.activeElement === document.body && before.current instanceof HTMLElement) {
        before.current.focus();
      }
    };
  }, []);
  useEffect(() => {
    if (!isUnknown && document.activeElement === document.body) {
      first.current?.focus();
    }
  }, [isUnknown]);
  return first;
}

/** What is asked before something goes live or away. It stays until that is settled, and says where nobody knows what came of it. */
export function Question({ title, text, yes, isRemoval = false, no, action, what, onYes, onNo }: Props) {
  const id = useId();
  const state = commandOf(action).useSnapshot();
  const first = useFocus(state === "unknown");
  const isWaiting = useIsChanging(action) || state !== "idle";
  return (
    <div
      role="alertdialog"
      aria-labelledby={id}
      aria-describedby={id + "text"}
      className={"flex flex-col gap-2 rounded-md border-[1.5px] p-2.5 " + (isRemoval ? "border-bad" : "border-now")}
    >
      <strong id={id}>{title}</strong>
      <span id={id + "text"}>{text}</span>
      <div className="flex gap-2">
        <WaitingButton ref={first} look={isRemoval ? "risk" : "now"} isWaiting={isWaiting} onClick={onYes}>
          {yes}
        </WaitingButton>
        <WaitingButton isWaiting={isWaiting} onClick={onNo}>
          {no}
        </WaitingButton>
      </div>
      <NotKnown {...{ action, what }} />
    </div>
  );
}
