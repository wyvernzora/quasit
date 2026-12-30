import { useState } from "react";

import { cn } from "../../components/ui/utils.js";
import { control } from "../../controls/form.js";
import type { TaskEntry } from "../../tasks/entries.js";
import { shortName } from "../../tasks/sets.js";
import type { TaskReads } from "../reads.js";

import { grantControl, needsNamespace } from "./grant.js";
import { isNamespace, namespaceOf } from "./namespace.js";
import { type Offered, offeredTo } from "./offered.js";
import type { Closing } from "./opener.js";
import { Picker } from "./picker.js";
import { usePicks } from "./picks.js";

interface Props {
  readonly task: TaskEntry;
  readonly tasks: readonly TaskEntry[];
  readonly contracts: TaskReads["contracts"];
  /** The text of the task's `task.yaml` now. */
  readonly source: string;
  readonly onGrant: (picked: readonly Offered[], text: string) => void;
  readonly closing: Closing;
}

/** Picks what else a task may call, with the namespace that a key-value tool among it needs. */
export function ToolPicker({ task, tasks, contracts, source, onGrant, closing }: Props) {
  const granted = new Set(task.tools.map(({ target }) => target));
  const offered = offeredTo(task.name, tasks, contracts.data, granted);
  const picks = usePicks(offered);
  const [namespace, setNamespace] = useState(namespaceOf(task.name));
  const { picked } = picks;
  const { text, ...words } = grantControl(picked, namespace, source);
  const grant = (granting: string) => () => {
    onGrant(picked, granting);
  };
  return (
    <Picker
      title={"Tools " + shortName(task.name) + " may call"}
      {...{ offered, contracts, picks, words, closing }}
      onGrant={text === undefined ? undefined : grant(text)}
      field={needsNamespace(picked) && namespaceField(namespace, setNamespace)}
    />
  );
}

const namespaceField = (namespace: string, onNamespace: (namespace: string) => void) => (
  <label className="flex items-center gap-2 font-semibold">
    Namespace
    <input
      type="text"
      autoComplete="off"
      spellCheck={false}
      className={cn(control, "min-h-[30px]")}
      aria-invalid={!isNamespace(namespace.trim())}
      value={namespace}
      onChange={event => {
        onNamespace(event.target.value);
      }}
    />
  </label>
);
