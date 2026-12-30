import { type ComponentProps, type KeyboardEvent, useRef, useState } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";
import { useSay } from "../../controls/toast.js";
import { draftState, typed } from "../../draft/store.js";
import { isUnloaded, type TaskEntry } from "../../tasks/entries.js";
import { shortName } from "../../tasks/sets.js";
import type { ManifestFile } from "../manifest/file.js";
import { editableFile } from "../may-call/edits.js";
import type { TaskReads } from "../reads.js";

import { grantedText } from "./grant.js";
import type { Offered } from "./offered.js";
import { Picker } from "./picker.js";

interface Props {
  readonly task: TaskEntry;
  readonly tasks: readonly TaskEntry[];
  readonly contracts: TaskReads["contracts"];
  readonly file: Parameters<typeof editableFile>[0];
}

/**
 * The button under what a task may call, in the overview's grid, and the picker it opens below. Neither is there for a
 * file that cannot be changed here or a task that does not load. Closed, the picker leaves the focus on the button.
 */
export function GrantTool({ task, tasks, contracts, file: read }: Props) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const grant = useGrant(shortName(task.name));
  const file = editableFile(read);
  if (file === undefined || isUnloaded(task)) {
    return null;
  }
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (open && event.key === "Escape") {
      event.preventDefault();
      close();
    }
  };
  const onGrant = (picked: readonly Offered[], text: string) => {
    grant(file, picked, text);
    close();
  };
  return (
    <>
      <div className="col-start-5">
        <OpenButton
          ref={button}
          aria-expanded={open}
          onKeyDown={onKeyDown}
          onClick={() => {
            setOpen(!open);
            // Not every browser focuses a button it clicks, and Escape is heard where the focus is.
            button.current?.focus();
          }}
        />
      </div>
      {open && <Picker {...{ task, tasks, contracts, onKeyDown, onGrant }} source={file.text ?? ""} onCancel={close} />}
    </>
  );
}

const OpenButton = (props: ComponentProps<typeof ConsoleButton>) => (
  <ConsoleButton small look="draft" {...props}>
    <Icon name="draft" />
    Grant a tool
  </ConsoleButton>
);

/** Writes the file with the grants into the draft as text typed into it is, and says so. */
function useGrant(task: string) {
  const say = useSay();
  return ({ path, published }: ManifestFile, picked: readonly Offered[], text: string) => {
    const starts = draftState().files.size === 0;
    typed(path, text, published);
    say(grantedText(picked, task, starts), "draft");
  };
}
