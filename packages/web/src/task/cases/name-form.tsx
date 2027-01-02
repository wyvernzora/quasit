import { useId, useState } from "react";

import type { Ending } from "../../cases/edits.js";
import { control, FormField, invalid } from "../../controls/form.js";
import { CommandButton } from "../../run/header.js";

interface Props {
  /** What the form does, which names it. */
  readonly title: string;
  readonly label: string;
  readonly help?: string;
  /** The name that it starts with. */
  readonly initial: string;
  readonly submit: string;
  readonly send: (name: string) => Promise<Ending>;
  readonly onSaved: (name: string) => void;
  readonly onCancel: () => void;
}

/** Sends the name that is typed, which stays until the draft has it and for as long as nobody knows that. */
function useSend({ initial, send, onSaved }: Props) {
  const [name, setName] = useState(initial);
  const [refusal, setRefusal] = useState<string>();
  const [isSending, setIsSending] = useState(false);
  const submit = async () => {
    setRefusal(undefined);
    setIsSending(true);
    const ending = await send(name);
    setIsSending(false);
    if (ending === "saved") {
      onSaved(name);
    } else {
      setRefusal(ending?.refusal);
    }
  };
  return { name, setName, refusal, isSending, submit };
}

/** The name of a case, a new one or one that gets another name. */
export function NameForm(props: Props) {
  const { title, label, help, submit: submitLabel, onCancel } = props;
  const { name, setName, refusal, isSending, submit } = useSend(props);
  const field = useId();
  return (
    <form
      aria-label={title}
      className="flex w-full flex-col gap-2 rounded-md border bg-card p-2.5"
      onSubmit={event => {
        event.preventDefault();
        if (!isSending) {
          void submit();
        }
      }}
    >
      <FormField name={field} label={label} help={help} error={refusal}>
        <input
          {...invalid(field, refusal)}
          className={control}
          autoFocus
          required
          readOnly={isSending}
          maxLength={120}
          value={name}
          onChange={event => {
            setName(event.target.value);
          }}
        />
      </FormField>
      <div className="flex gap-2">
        <CommandButton type="submit" look="draft" isInert={isSending}>
          {isSending ? "Saving" : submitLabel}
        </CommandButton>
        <CommandButton type="button" isInert={isSending} onPress={onCancel}>
          Cancel
        </CommandButton>
      </div>
    </form>
  );
}
