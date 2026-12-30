import { type SubmitEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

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
import { publishedState } from "../../version/published.js";

import { lostText, onOneLine, saveDescription } from "./save.js";

/**
 * The task's description under its title, with the design's pencil, seen while the pointer is over the line or the focus
 * on it, that turns it into a field: for a task that loads from files the server lists, once the draft was read. An open
 * field stays, with what was typed, though the server keeps no draft any more.
 */
export function TaskDescription({ task }: { readonly task: TaskEntry }) {
  const [editing, setEditing] = useState(false);
  const pencil = useRef<HTMLButtonElement>(null);
  const { status } = useDraftState();
  const { path, description } = task;
  const name = shortName(task.name);
  if (editing && path !== undefined) {
    const onClose = () => {
      // The pencil is there to take the focus back only once the field is gone.
      flushSync(() => {
        setEditing(false);
      });
      pencil.current?.focus();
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
        ref={pencil}
        type="button"
        aria-label={"Edit the description of " + name}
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
  readonly task: { readonly name: string; readonly path: string };
  readonly description: string;
  readonly onClose: () => void;
}

const key = "task-description";

/** The field that changes a task's description in the draft: Enter saves and Escape cancels, as its buttons do. */
function DescriptionField({ task, description, onClose }: FieldProps) {
  const { input, typed, type, saving, refusal, save } = useSave(task, onClose);
  const [opened] = useState(() => onOneLine(description));
  const text = typed ?? opened;
  const empty = text.trim() === "";
  const error = empty ? "Enter a description." : refusal;
  return (
    <>
      <form
        className="flex flex-wrap items-center gap-1.5"
        onSubmit={(event: SubmitEvent) => {
          event.preventDefault();
          save();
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
            type(event.target.value);
          }}
        />
        {buttons({ off: saving || empty, saving, onClose })}
      </form>
      {error !== undefined && <FieldError id={errorId(key)}>{error}</FieldError>}
    </>
  );
}

/**
 * What was typed, none when nobody did, a save of it in flight, why the last was refused until more is typed, and how to
 * start one, which closes the field once stored. A refusal goes back to the `input`, or, when the field is gone, as when
 * another page was opened, to a toast.
 */
function useSave(task: FieldProps["task"], onClose: () => void) {
  const say = useSay();
  const mounted = useMounted();
  const unsaved = useUnsaved(task.name);
  const input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  useLayoutEffect(() => {
    // A Save button that was clicked lost the focus as it went off.
    if (refusal !== undefined) {
      input.current?.focus();
    }
  }, [refusal]);
  const save = async () => {
    unsaved.current = false;
    setSaving(true);
    setRefusal(undefined);
    const saved = await saveDescription(task, typed?.trim());
    setSaving(false);
    if ("refusal" in saved) {
      if (mounted.current) {
        unsaved.current = true;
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
  const type = (text: string) => {
    unsaved.current = true;
    setTyped(text);
    setRefusal(undefined);
  };
  return { input, typed, type, saving, refusal, save: () => void save() };
}

/**
 * Whether the field alone holds what was typed, neither stored nor on its way, for the caller to set. A toast says that
 * it was not saved when the field goes with a page made anew for another commit.
 */
function useUnsaved(task: string) {
  const say = useSay();
  const unsaved = useRef(false);
  useEffect(() => {
    const { round } = publishedState();
    return () => {
      const lost = lostText(task, { unsaved: unsaved.current, moved: publishedState().round !== round });
      if (lost !== undefined) {
        say(lost, "info");
      }
    };
  }, []);
  return unsaved;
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
