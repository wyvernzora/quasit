import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { control, FormField, invalid } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { kindText } from "../entries.js";

import { type Kind, kinds } from "./new.js";
import { nameError, newTaskLabel, type Taken } from "./name.js";

interface Props {
  readonly set: string;
  readonly taken: Taken;
  /** Why no task can be created now, if none can: what was typed waits in the dialog. */
  readonly waiting: ReactNode;
  readonly onCreate: (name: string, kind: Kind) => void;
  /** Hears of the dialog closed, by Escape too. */
  readonly onClose: () => void;
}

/** Asks for a new task's name and kind. The name's error shows once something was typed; until then Create is just off. */
export function NewTaskDialog({ set, taken, waiting, onCreate, onClose }: Props) {
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [name, setName] = useState<string>();
  const [kind, setKind] = useState<Kind>("typescript");
  const error = nameError(name ?? "", set, taken);
  useLayoutEffect(() => {
    box.current?.showModal();
  }, []);
  return (
    <dialog
      ref={box}
      aria-labelledby={id}
      onClose={onClose}
      className="m-auto w-[420px] rounded-lg border-[1.5px] border-dashed border-draft bg-card px-3.5 py-3 text-foreground backdrop:bg-black/30"
    >
      <form
        className="flex flex-col gap-3"
        onSubmit={event => {
          event.preventDefault();
          if (error === undefined && !waiting) {
            box.current?.close();
            onCreate(name ?? "", kind);
          }
        }}
      >
        <h2 id={id} className="text-[14px] font-bold">
          {newTaskLabel(set)}
        </h2>
        {nameField(name ?? "", name === undefined ? undefined : error, setName)}
        {kindField(kind, setKind)}
        {waiting}
        {buttons(error !== undefined || Boolean(waiting), () => box.current?.close())}
      </form>
    </dialog>
  );
}

const nameField = (name: string, error: string | undefined, onName: (name: string) => void) => (
  <FormField name="new-task-name" label="Name" error={error}>
    <input
      type="text"
      name="name"
      autoFocus
      autoComplete="off"
      spellCheck={false}
      className={control}
      {...invalid("new-task-name", error)}
      value={name}
      onChange={event => {
        onName(event.target.value);
      }}
    />
  </FormField>
);

const kindField = (kind: Kind, onKind: (kind: Kind) => void) => (
  <fieldset className="m-0 flex gap-4 border-0 p-0">
    <legend className="mb-1.5 px-0.5 font-semibold">Kind</legend>
    {kinds.map(each => (
      <label key={each} className="flex items-center gap-1.5">
        <input
          type="radio"
          name="kind"
          checked={kind === each}
          onChange={() => {
            onKind(each);
          }}
        />
        {kindText(each)}
      </label>
    ))}
  </fieldset>
);

const buttons = (off: boolean, onCancel: () => void) => (
  <div className="flex gap-2">
    <ConsoleButton type="submit" look="draft" disabled={off}>
      <Icon name="draft" />
      Create in draft
    </ConsoleButton>
    <ConsoleButton type="button" onClick={onCancel}>
      Cancel
    </ConsoleButton>
  </div>
);
