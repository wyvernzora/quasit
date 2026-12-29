import { type SubmitEvent, useLayoutEffect, useRef, useState } from "react";

import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";
import { errorId } from "../../controls/field-id.js";
import { control, FieldError, invalid } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { subLine } from "../../controls/page-header.js";
import { useSay } from "../../controls/toast.js";
import { useDraftState } from "../../draft/store.js";
import { useMounted } from "../../reads/use-mounted.js";
import { isUnloaded, type TaskEntry } from "../../tasks/entries.js";
import { shortName } from "../../tasks/sets.js";

import { onOneLine, saveDescription } from "./save.js";

/**
 * The task's description under its title, with the design's pencil, seen while the pointer is over the line or the focus
 * on it, that turns it into a field: for a task that loads from files the server lists, once the draft was read. An open
 * field stays, with what was typed, though the server keeps no draft any more.
 */
export function TaskDescription({ task }: { readonly task: TaskEntry }) {
  // The pencil takes the focus back from the field once it is `closed`, until the focus leaves it, and never on arrival.
  const [field, setField] = useState<"initial" | "editing" | "closed">("initial");
  const { status } = useDraftState();
  const { path, description } = task;
  const name = shortName(task.name);
  if (field === "editing" && path !== undefined) {
    const onClose = () => {
      setField("closed");
    };
    return <DescriptionField task={{ name, path }} description={description} onClose={onClose} />;
  }
  const text = description || "No description yet.";
  if (status !== "read" || path === undefined || isUnloaded(task)) {
    return <p className={subLine}>{text}</p>;
  }
  return (
    <p className={cn(subLine, "group flex items-center gap-1")}>
      {text}
      <button
        type="button"
        aria-label={"Edit the description of " + name}
        autoFocus={field === "closed"}
        onBlur={() => {
          // Made anew later, as when the task loads again, it must not take the focus from where it went.
          setField(now => (now === "closed" ? "initial" : now));
        }}
        onClick={() => {
          setField("editing");
        }}
        className="inline-flex size-7 flex-none cursor-pointer items-center justify-center rounded-md border border-transparent opacity-0 group-hover:opacity-100 hover:border-node hover:text-foreground focus-visible:opacity-100"
      >
        <Icon name="edit" />
      </button>
    </p>
  );
}

interface FieldProps {
  readonly task: { readonly name: string; readonly path: string };
  readonly description: string;
  readonly onClose: () => void;
}

const key = "task-description";

/** The field that changes a task's description in the draft: Enter saves and Escape cancels, as its buttons do. */
function DescriptionField({ task, description, onClose }: FieldProps) {
  const { input, opened, saving, refusal, save, forget } = useSave(task, description, onClose);
  const [text, setText] = useState(opened);
  const empty = text.trim() === "";
  const error = empty ? "Enter a description." : refusal;
  return (
    <>
      <form
        className="flex flex-wrap items-center gap-1.5"
        onSubmit={(event: SubmitEvent) => {
          event.preventDefault();
          save(text.trim());
        }}
        onKeyDown={event => {
          if (event.key === "Escape" && !event.nativeEvent.isComposing && !saving) {
            onClose();
          }
        }}
      >
        <input
          ref={input}
          type="text"
          aria-label="Description"
          autoFocus
          autoComplete="off"
          readOnly={saving}
          className={cn(control, "w-[min(720px,100%)]")}
          {...invalid(key, error)}
          value={text}
          onChange={event => {
            setText(event.target.value);
            forget();
          }}
        />
        {buttons({ off: saving || empty, saving, onClose })}
      </form>
      {error !== undefined && <FieldError id={errorId(key)}>{error}</FieldError>}
    </>
  );
}

/**
 * A save in flight, why the last was refused until it is forgotten, and how to start one, which closes the field once
 * stored, or at once when the text is the one the field `opened` with. A refusal goes back to the `input`, or, when the
 * field is gone, as when another page was opened, to a toast.
 */
function useSave(task: FieldProps["task"], description: string, onClose: () => void) {
  const [opened] = useState(() => onOneLine(description));
  const say = useSay();
  const mounted = useMounted();
  const input = useRef<HTMLInputElement>(null);
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  useLayoutEffect(() => {
    // A Save button that was clicked lost the focus as it went off.
    if (refusal !== undefined) {
      input.current?.focus();
    }
  }, [refusal]);
  const save = async (text: string) => {
    // The description may have changed elsewhere since, which a field nobody typed in must not take back.
    if (text === opened) {
      onClose();
      return;
    }
    setSaving(true);
    setRefusal(undefined);
    const saved = await saveDescription(task, text);
    setSaving(false);
    if ("refusal" in saved) {
      if (mounted.current) {
        setRefusal(saved.refusal);
      } else {
        say(saved.refusal, "info");
      }
      return;
    }
    if (saved.news !== undefined) {
      say(saved.news, "draft");
    }
    onClose();
  };
  const forget = () => {
    setRefusal(undefined);
  };
  return { input, opened, saving, refusal, save: (text: string) => void save(text), forget };
}

const buttons = ({ off, saving, onClose }: { off: boolean; saving: boolean; onClose: () => void }) => (
  <>
    <ConsoleButton type="submit" small look="draft" disabled={off}>
      <Icon name="draft" />
      Save to draft
    </ConsoleButton>
    <ConsoleButton type="button" small disabled={saving} onClick={onClose}>
      Cancel
    </ConsoleButton>
  </>
);
