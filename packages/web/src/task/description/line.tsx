import { type SubmitEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";
import { errorId } from "../../controls/field-id.js";
import { control, FieldError, invalid } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { subLine } from "../../controls/page-header.js";
import { errorsOf } from "../../draft/findings.js";
import { shortName } from "../../tasks/sets.js";
import type { TaskView } from "../view.js";

/** A description on one line, which is all the field holds. */
const onOneLine = (description: string) => description.replaceAll(/\s*\n\s*/g, " ");

/**
 * The task's description under its title, with the design's pencil, seen while the pointer is over the line or the focus
 * on it, that turns it into a field. What is typed there is saved as every other field is, and Cancel takes back what is not saved yet.
 */
export function TaskDescription({ view: { session, row, values, faults } }: { readonly view: TaskView }) {
  const [editing, setEditing] = useState(false);
  const pencil = useRef<HTMLButtonElement>(null);
  const { description } = values;
  const error = errorsOf(faults.found, "description");
  if (editing) {
    const onClose = (isKept: boolean) => {
      if (isKept) {
        void session.save();
      } else {
        session.takeBack("description");
      }
      // The pencil is there to take the focus back only once the field is gone.
      flushSync(() => {
        setEditing(false);
      });
      pencil.current?.focus();
    };
    const onType = (typed: string) => {
      session.edit({ description: typed });
    };
    return <DescriptionField {...{ description, error, onType, onClose }} />;
  }
  return (
    <p className={cn(subLine, "group flex items-center gap-1")}>
      {description || "No description yet."}
      {error !== undefined && <FieldError>{error}</FieldError>}
      <button
        ref={pencil}
        type="button"
        aria-label={"Edit the description of " + shortName(row.task.name)}
        onClick={() => {
          setEditing(true);
        }}
        className="inline-flex size-7 flex-none cursor-pointer items-center justify-center rounded-md border border-transparent opacity-0 group-hover:opacity-100 hover:border-node hover:text-foreground focus-visible:opacity-100"
      >
        <Icon name="edit" />
      </button>
    </p>
  );
}

interface FieldProps {
  readonly description: string;
  readonly error: string | undefined;
  readonly onType: (description: string) => void;
  /** With whether what was typed is saved, or taken back. */
  readonly onClose: (isKept: boolean) => void;
}

const key = "task-description";

/** The field that changes a task's description in the draft: Enter saves and Escape cancels, as its buttons do. */
function DescriptionField({ description, error: found, onType, onClose }: FieldProps) {
  const error = description.trim() === "" ? "Enter a description." : found;
  return (
    <>
      <form
        className="flex flex-wrap items-center gap-1.5"
        onSubmit={(event: SubmitEvent) => {
          event.preventDefault();
          onClose(true);
        }}
        onKeyDown={({ key: pressed, nativeEvent }) => {
          if (pressed === "Escape" && !nativeEvent.isComposing) {
            onClose(false);
          }
        }}
      >
        <input
          type="text"
          aria-label="Description"
          autoFocus
          autoComplete="off"
          className={cn(control, "w-[min(720px,100%)]")}
          {...invalid(key, error)}
          value={onOneLine(description)}
          onChange={event => {
            onType(event.target.value);
          }}
        />
        {buttons(description.trim() === "", () => {
          onClose(false);
        })}
      </form>
      {error !== undefined && <FieldError id={errorId(key)}>{error}</FieldError>}
    </>
  );
}

const buttons = (off: boolean, onCancel: () => void) => (
  <>
    <ConsoleButton type="submit" small look="draft" disabled={off}>
      <Icon name="draft" />
      Save to draft
    </ConsoleButton>
    <ConsoleButton type="button" small onClick={onCancel}>
      Cancel
    </ConsoleButton>
  </>
);
