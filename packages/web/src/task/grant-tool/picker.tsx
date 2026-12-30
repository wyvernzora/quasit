import { type ReactNode, useState } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { control } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import type { TaskReads } from "../reads.js";

import { Groups } from "./groups.js";
import { type GrantControl, pickedText } from "./grant.js";
import type { Offered } from "./offered.js";
import type { Closing } from "./opener.js";
import { pickerSets } from "./sets.js";
import { SetList } from "./set-list.js";

/** What was picked, in that order, of what is `offered`: what can no longer be granted is not picked any more. */
export function usePicks(offered: readonly Offered[]) {
  const [targets, setTargets] = useState<readonly string[]>([]);
  const picked = targets.flatMap(target => offered.find(each => each.target === target && !each.off) ?? []);
  const onToggle = (target: string) => {
    setTargets(targets.includes(target) ? targets.filter(each => each !== target) : [...targets, target]);
  };
  return { picked, onToggle };
}

interface Props extends Omit<FooterProps, "picked"> {
  readonly title: string;
  readonly offered: readonly Offered[];
  /** The read of the tools among what is offered, none where only tasks are. */
  readonly contracts?: TaskReads["contracts"];
  readonly picks: ReturnType<typeof usePicks>;
}

/**
 * The panel across the overview that picks what to grant or whom to grant it: a filter, the sets, a card for each
 * target, and a footer that grants what was picked.
 */
export function Picker({ title, offered, contracts, picks, ...footer }: Props) {
  const [query, setQuery] = useState("");
  const [set, setSet] = useState<string>();
  const sets = pickerSets(offered, contracts?.data?.unreachable ?? []);
  return (
    <div
      role="dialog"
      aria-label={title}
      // So that Escape is heard after a click beside its controls.
      tabIndex={-1}
      onKeyDown={footer.closing.onKeyDown}
      className="col-span-full row-start-4 flex flex-col gap-2.5 rounded-lg border-[1.5px] border-dashed border-draft bg-[#fbfaff] px-3.5 py-3 outline-none dark:bg-card"
    >
      {pickerTop(title, query, setQuery)}
      <div className="grid h-[260px] grid-cols-[210px_minmax(0,1fr)] gap-3">
        <SetList {...{ offered, sets, query }} chosen={set} onChoose={setSet} />
        <Groups {...{ offered, sets, contracts, ...picks }} view={{ set, query }} />
      </div>
      <Footer {...footer} picked={picks.picked} />
    </div>
  );
}

const pickerTop = (title: string, query: string, onQuery: (query: string) => void) => (
  <div className="flex items-center gap-2.5">
    <h3 className="flex-1 text-[14px] font-bold text-ink-2">{title}</h3>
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

interface FooterProps {
  readonly picked: readonly Offered[];
  readonly words: Pick<GrantControl, "label" | "title">;
  /** Grants what was picked, none while that cannot be. */
  readonly onGrant: (() => void) | undefined;
  /** What else the grant asks for, beside its button. */
  readonly field?: ReactNode;
  readonly closing: Closing;
}

/** What was picked, and the buttons that grant it, which closes the picker, or only close it. */
function Footer({ picked, words: { label, title }, onGrant, field, closing: { close } }: FooterProps) {
  return (
    <div className="flex items-center gap-2">
      <Help className="min-w-0 flex-1 truncate">{pickedText(picked)}</Help>
      {field}
      <ConsoleButton
        small
        look="draft"
        title={title}
        disabled={onGrant === undefined}
        onClick={() => {
          onGrant?.();
          close();
        }}
      >
        <Icon name="draft" />
        {label}
      </ConsoleButton>
      <ConsoleButton small onClick={close}>
        Cancel
      </ConsoleButton>
    </div>
  );
}
