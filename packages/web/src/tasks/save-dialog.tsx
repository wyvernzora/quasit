import { type ReactNode, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { FormDialog } from "../controls/dialog.js";
import { FieldError } from "../controls/form.js";
import { Icon } from "../controls/icon.js";
import { useSay } from "../controls/toast.js";
import { NotKnown } from "../draft/not-known.js";
import { CommandButton } from "../run/header.js";
import { commandOf } from "../saved/command.js";

/** What came of a save, which is nothing where nobody knows. */
export type Ending = "saved" | { readonly refusal: string } | undefined;

interface Props {
  readonly title: string;
  /** Whether it applies at once or goes into the draft. */
  readonly look: "now" | "draft";
  /** What the button says that saves it. */
  readonly label: string;
  /** The command that saves it, and what that may have done where nobody knows. */
  readonly action: string;
  readonly what: string;
  readonly isValid: boolean;
  /** Saves it. Once that is known, `isShown` tells whether the dialog is still open. */
  readonly send: (isShown: () => boolean) => Promise<Ending>;
  readonly onClose: () => void;
  /** The fields, which are off while they are saved. */
  readonly children: ReactNode;
}

/** Sends once at a time. What is refused is told in the dialog, or in a toast once that was closed. */
function useSend({ send, onClose }: Pick<Props, "send" | "onClose">) {
  const say = useSay();
  const [refusal, setRefusal] = useState<string>();
  const [isSending, setIsSending] = useState(false);
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);
  const submit = async () => {
    const focused = document.activeElement;
    setRefusal(undefined);
    setIsSending(true);
    const ending = await send(() => isShown.current);
    if (!isShown.current) {
      if (ending && ending !== "saved") {
        say(ending.refusal, "info");
      }
      return;
    }
    if (ending === "saved") {
      onClose();
      return;
    }
    // A field that is off cannot have the focus.
    flushSync(() => {
      setIsSending(false);
      setRefusal(ending?.refusal);
    });
    if (focused instanceof HTMLElement) {
      focused.focus();
    }
  };
  return { refusal, isSending, submit };
}

/**
 * Asks for the name and the set of something, and stays with what was typed until that is saved. An error at a field
 * stands for a refusal, which can be the same.
 */
export function SaveDialog({ title, look, label, action, what, isValid, send, onClose, children }: Props) {
  const command = commandOf(action);
  const { refusal, isSending, submit } = useSend({ send, onClose });
  const isBusy = command.useSnapshot() !== "idle" || isSending;
  const isInert = isBusy || !isValid;
  return (
    <FormDialog
      title={title}
      {...(look === "draft" && { className: "border-[1.5px] border-dashed border-draft" })}
      onClose={onClose}
      onSubmit={() => {
        if (!isInert) {
          void submit();
        }
      }}
    >
      <fieldset disabled={isSending} className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
        {children}
      </fieldset>
      <NotKnown command={command} what={what} />
      {isValid && refusal !== undefined && (
        <span role="alert">
          <FieldError>{refusal}</FieldError>
        </span>
      )}
      <div className="flex gap-2">
        <CommandButton type="submit" look={look} isInert={isInert}>
          <Icon name={look} />
          {isBusy ? "Saving" : label}
        </CommandButton>
        <CommandButton type="button" isInert={false} onPress={onClose}>
          Cancel
        </CommandButton>
      </div>
    </FormDialog>
  );
}
