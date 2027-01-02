import { useEffect, useId, useState } from "react";

import { ConsoleButton } from "../controls/button.js";
import { control, fieldId, FormField } from "../controls/form.js";

import type { ActionWords } from "./action-words.js";

interface Props {
  readonly words: ActionWords;
  /** Whether the draft cannot be published as it stands. */
  readonly blocked: boolean;
  readonly onPublish: (message: string) => void;
  readonly onCancel: () => void;
}

/**
 * The question before a publish, in a draft's violet: the message, which takes the focus, then the button, off
 * without one, and Cancel, which Escape does too wherever the focus is.
 */
export function PublishConfirm({ words, blocked, onPublish, onCancel }: Props) {
  const id = useId();
  const [message, setMessage] = useState(words.message);
  useEscape(onCancel);
  return (
    <div
      role="group"
      aria-labelledby={id}
      className="flex flex-col gap-2 rounded-md border-[1.5px] border-draft bg-draft-fill p-2.5"
    >
      <strong id={id}>{words.question}</strong>
      <span>The server looks at the review again first. If it still holds, this becomes the only live version.</span>
      <FormField name="publish-message" label="Message" error={undefined}>
        <input
          id={fieldId("publish-message")}
          autoFocus
          className={control}
          value={message}
          onChange={event => {
            setMessage(event.target.value);
          }}
        />
      </FormField>
      <div className="flex gap-2">
        <ConsoleButton
          look="publish"
          disabled={blocked || message.trim() === ""}
          onClick={() => {
            onPublish(message);
          }}
        >
          {words.confirm}
        </ConsoleButton>
        <ConsoleButton onClick={onCancel}>Cancel</ConsoleButton>
      </div>
    </div>
  );
}

/** Call `onEscape` for an Escape that nothing over the page, such as an open menu, took. */
function useEscape(onEscape: () => void) {
  useEffect(() => {
    const pressed = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) {
        onEscape();
      }
    };
    addEventListener("keydown", pressed);
    return () => {
      removeEventListener("keydown", pressed);
    };
  });
}
