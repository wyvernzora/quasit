import type { ComponentProps } from "react";

import { useSay } from "../../controls/toast.js";
import { draftState, typed } from "../../draft/store.js";
import { isUnloaded, type TaskEntry } from "../../tasks/entries.js";
import { shortName } from "../../tasks/sets.js";
import type { ManifestFile } from "../manifest/file.js";
import { editableFile } from "../may-call/edits.js";
import { grantsToast } from "../may-call/toast.js";
import type { TaskReads } from "../reads.js";

import { grantedText } from "./grant.js";
import type { Offered } from "./offered.js";
import { Opener } from "./opener.js";
import { ToolPicker } from "./tool-picker.js";

interface Props extends Pick<ComponentProps<typeof Opener>, "open" | "onOpen"> {
  readonly task: TaskEntry;
  readonly tasks: readonly TaskEntry[];
  readonly contracts: TaskReads["contracts"];
  readonly file: Parameters<typeof editableFile>[0];
}

/**
 * The button under what a task may call and the picker of what else it may. Neither is there for a file that cannot be
 * changed here or a task that does not load.
 */
export function GrantTool({ task, tasks, contracts, file: read, open, onOpen }: Props) {
  const grant = useGrant(shortName(task.name));
  const file = editableFile(read);
  if (file === undefined || isUnloaded(task)) {
    return null;
  }
  const onGrant = (picked: readonly Offered[], text: string) => {
    grant(file, picked, text);
  };
  return (
    <Opener
      text="Grant a tool"
      className="col-start-5"
      {...{ open, onOpen }}
      picker={closing => <ToolPicker {...{ task, tasks, contracts, onGrant, closing }} source={file.text ?? ""} />}
    />
  );
}

/** Writes the file with the grants into the draft as text typed into it is, and says so. */
function useGrant(task: string) {
  const say = useSay();
  return ({ path, published }: ManifestFile, picked: readonly Offered[], text: string) => {
    const starts = draftState().files.size === 0;
    typed(path, text, published);
    say(grantsToast([{ text, published }], task, grantedText(picked, task, starts)), "draft");
  };
}
