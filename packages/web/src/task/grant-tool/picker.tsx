import { type ReactNode, useState } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { control } from "../../controls/form.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";

import { Groups, type Unread } from "./groups.js";
import { pickedText } from "./grant.js";
import type { Offered } from "./offered.js";
import type { Closing } from "./opener.js";
import type { usePicks } from "./picks.js";
import { pickerSets } from "./sets.js";
import { SetList } from "./set-list.js";

interface Props extends Omit<FooterProps, "picked"> {
  readonly title: string;
  readonly offered: readonly Offered[];
  /** The names of the connections that did not tell their tools. */
  readonly silent: readonly string[];
  readonly unread: readonly Unread[];
  /** What else the grant asks for, over the footer. */
  readonly field?: ReactNode;
  readonly picks: ReturnType<typeof usePicks>;
}

/**
 * The panel across the overview that picks what to grant or whom to grant it: a filter, the sets, a card for each
 * target, and a footer that grants what was picked.
 */
export function Picker({ title, offered, silent, unread, picks, field, ...footer }: Props) {
  const [query, setQuery] = useState("");
  const [set, setSet] = useState<string>();
  const sets = pickerSets(offered, silent);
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
        <Groups {...{ offered, sets, unread, ...picks }} view={{ set, query }} />
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5 empty:hidden">{field}</div>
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
  /** The words of the button that grants. */
  readonly label: string;
  /** Grants what was picked, none while that cannot be. */
  readonly onGrant: (() => void) | undefined;
  readonly closing: Closing;
}

/** What was picked, and the buttons that grant it, which closes the picker, or only close it. */
function Footer({ picked, label, onGrant, closing: { close } }: FooterProps) {
  return (
    <div className="flex items-center gap-2">
      <Help className="min-w-0 flex-1 truncate">{pickedText(picked)}</Help>
      <ConsoleButton
        small
        look="draft"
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
