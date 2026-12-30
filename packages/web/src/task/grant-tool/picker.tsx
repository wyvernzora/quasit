import { type KeyboardEventHandler, useState } from "react";

import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";
import { control } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { grantsIn } from "../../manifest/new-grants.js";
import type { TaskEntry } from "../../tasks/entries.js";
import { shortName } from "../../tasks/sets.js";
import type { TaskReads } from "../reads.js";

import { Groups } from "./groups.js";
import { grantControl, needsNamespace, pickedText } from "./grant.js";
import { type Offered, offeredTo } from "./offered.js";
import { pickerSets } from "./sets.js";
import { SetList } from "./set-list.js";

interface Props {
  readonly task: TaskEntry;
  readonly tasks: readonly TaskEntry[];
  readonly contracts: TaskReads["contracts"];
  /** The text of the task's `task.yaml` now. */
  readonly source: string;
  readonly onKeyDown: KeyboardEventHandler;
  readonly onGrant: (picked: readonly Offered[], text: string) => void;
  readonly onCancel: () => void;
}

/**
 * The panel across the overview that picks what else a task may call: a filter, the sets, a card for each target, and
 * a footer that grants what was picked. What the file or the server no longer lets be granted is not picked any more.
 */
export function Picker({ task, tasks, contracts, source, onKeyDown, onGrant, onCancel }: Props) {
  const [query, setQuery] = useState("");
  const [set, setSet] = useState<string>();
  const [targets, setTargets] = useState<readonly string[]>([]);
  const [namespace, setNamespace] = useState(shortName(task.name));
  const granted = new Set(grantsIn(source).map(({ target }) => target));
  const offered = offeredTo(task.name, tasks, contracts.data, granted);
  const sets = pickerSets(offered, contracts.data?.unreachable ?? []);
  const picked = targets.flatMap(target => offered.find(each => each.target === target && !each.off) ?? []);
  const onToggle = (target: string) => {
    setTargets(targets.includes(target) ? targets.filter(each => each !== target) : [...targets, target]);
  };
  return (
    <div
      role="dialog"
      aria-label={"Tools " + shortName(task.name) + " may call"}
      // So that Escape is heard after a click beside its controls.
      tabIndex={-1}
      onKeyDown={onKeyDown}
      className="col-span-full flex flex-col gap-2.5 rounded-lg border-[1.5px] border-dashed border-draft bg-[#fbfaff] px-3.5 py-3 outline-none dark:bg-card"
    >
      {pickerTop(shortName(task.name), query, setQuery)}
      <div className="grid h-[260px] grid-cols-[210px_minmax(0,1fr)] gap-3">
        <SetList {...{ offered, sets, query }} chosen={set} onChoose={setSet} />
        <Groups {...{ offered, sets, contracts, picked, onToggle }} view={{ set, query }} />
      </div>
      <Footer {...{ picked, namespace, source, onGrant, onCancel }} onNamespace={setNamespace} />
    </div>
  );
}

const pickerTop = (task: string, query: string, onQuery: (query: string) => void) => (
  <div className="flex items-center gap-2.5">
    <h3 className="flex-1 text-[14px] font-bold text-ink-2">Tools {task} may call</h3>
    <input
      type="search"
      aria-label="Filter by name or set"
      placeholder="Filter by name or set"
      className={control + " w-[260px]"}
      value={query}
      onChange={event => {
        onQuery(event.target.value);
      }}
    />
  </div>
);

const namespaceField = (namespace: string, onNamespace: (namespace: string) => void) => (
  <label className="flex items-center gap-2 font-semibold">
    Namespace
    <input
      type="text"
      autoComplete="off"
      spellCheck={false}
      className={cn(control, "min-h-[30px]")}
      aria-invalid={namespace.trim() === ""}
      value={namespace}
      onChange={event => {
        onNamespace(event.target.value);
      }}
    />
  </label>
);

interface FooterProps extends Pick<Props, "source" | "onGrant" | "onCancel"> {
  readonly picked: readonly Offered[];
  readonly namespace: string;
  readonly onNamespace: (namespace: string) => void;
}

/** What was picked, the namespace that a key-value tool among it needs, and the button that grants it. */
function Footer({ picked, namespace, source, onNamespace, onGrant, onCancel }: FooterProps) {
  const { label, title, text } = grantControl(picked, namespace, source);
  return (
    <div className="flex items-center gap-2">
      <Help className="min-w-0 flex-1 truncate">{pickedText(picked)}</Help>
      {needsNamespace(picked) && namespaceField(namespace, onNamespace)}
      <ConsoleButton
        small
        look="draft"
        title={title}
        disabled={text === undefined}
        onClick={() => {
          if (text !== undefined) {
            onGrant(picked, text);
          }
        }}
      >
        <Icon name="draft" />
        {label}
      </ConsoleButton>
      <ConsoleButton small onClick={onCancel}>
        Cancel
      </ConsoleButton>
    </div>
  );
}
