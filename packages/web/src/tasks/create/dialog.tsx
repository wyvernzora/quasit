import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { control, FormField, invalid } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { settings } from "../../saved/settings.js";
import { kindText } from "../entries.js";
import { SetField } from "../set-field.js";
import { setOf, typedSet } from "../sets.js";

import { type Kind, kinds } from "./new.js";
import { fullName, nameError, newSetError, type Taken } from "./name.js";

interface Props {
  /** The set that it starts with. */
  readonly set: string;
  readonly taken: Taken;
  /** Why no task can be created now, if none can: what was typed waits in the dialog. */
  readonly waiting: ReactNode;
  /** Hears the whole name of the task. */
  readonly onCreate: (task: string, kind: Kind) => void;
  /** Hears of the dialog closed, by Escape too. */
  readonly onClose: () => void;
}

/** What is typed of the name and the set of a new task. */
function useTyped(startSet: string, taken: Taken) {
  const [name, setName] = useState<string>();
  const [set, setSet] = useState(startSet);
  const connections = settings.useSnapshot().value?.connections.map(each => each.name) ?? [];
  const errors = { name: nameError(name ?? "", typedSet(set), taken), set: newSetError(set, connections) };
  const isValid = errors.name === undefined && errors.set === undefined;
  return { name, set, errors, isValid, task: fullName(typedSet(set), name ?? ""), setName, setSet };
}

/** Asks for a new task's name, set and kind. The name's error shows once something was typed; until then Create is just off. */
export function NewTaskDialog({ set, taken, waiting, onCreate, onClose }: Props) {
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  const typed = useTyped(set, taken);
  const [kind, setKind] = useState<Kind>("typescript");
  const isOff = !typed.isValid || Boolean(waiting);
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
          if (!isOff) {
            box.current?.close();
            onCreate(typed.task, kind);
          }
        }}
      >
        <h2 id={id} className="text-[14px] font-bold">
          New task
        </h2>
        {nameField(typed.name ?? "", typed.name === undefined ? undefined : typed.errors.name, typed.setName)}
        {setField(typed, taken)}
        {kindField(kind, setKind)}
        {waiting}
        {buttons(isOff, () => box.current?.close())}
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

const setField = ({ set, errors, setSet }: ReturnType<typeof useTyped>, taken: Taken) => (
  <SetField
    name="new-task-set"
    value={set}
    sets={taken.map(task => setOf(task.name))}
    error={errors.set}
    onChange={setSet}
  />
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
