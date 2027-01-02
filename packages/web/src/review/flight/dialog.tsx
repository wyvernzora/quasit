import { useEffect, useId, useLayoutEffect, useRef } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { commandOf, type CommandState } from "../../saved/command.js";
import { reviewState } from "../opened/store.js";

import { dialogWords } from "./words.js";

/**
 * From a publish until what it came to is known or given up, a modal dialog that holds the page still: nothing behind
 * it can be typed in, pressed or reached. Escape does not close it.
 */
export function FlightDialog() {
  const state = commandOf("publish").useSnapshot();
  return state === "idle" ? null : <BlockingDialog state={state} />;
}

function BlockingDialog({ state }: { readonly state: Exclude<CommandState, "idle"> }) {
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  const { title, body } = dialogWords(reviewState.useSnapshot().targetId)[state];
  useLayoutEffect(() => {
    const shown = box.current;
    shown?.showModal();
    return () => {
      shown?.close();
    };
  }, []);
  // A button that turns off or goes would leave the focus on the page behind.
  useEffect(() => {
    (box.current?.querySelector<HTMLElement>("button:enabled") ?? box.current)?.focus();
  }, [state]);
  return (
    <dialog
      ref={box}
      tabIndex={-1}
      aria-labelledby={id}
      // Chrome closes a dialog on a second Escape though `cancel` is prevented, but not one that nothing may close.
      closedby="none"
      onCancel={event => {
        event.preventDefault();
      }}
      className="m-auto max-w-[420px] rounded-md border-[1.5px] border-draft bg-card p-4 [overflow-wrap:anywhere] text-foreground outline-none backdrop:bg-black/30"
    >
      <div id={id} aria-live="polite" className="flex flex-col gap-2">
        <strong>{title}</strong>
        <span>{body}</span>
      </div>
      {state === "unknown" && dialogButtons}
    </dialog>
  );
}

const dialogButtons = (
  <div className="mt-3 flex gap-2">
    <ConsoleButton
      look="publish"
      onClick={() => {
        commandOf("publish").askAgain();
      }}
    >
      Check again
    </ConsoleButton>
    <ConsoleButton
      onClick={() => {
        commandOf("publish").giveUp();
      }}
    >
      Close
    </ConsoleButton>
  </div>
);
