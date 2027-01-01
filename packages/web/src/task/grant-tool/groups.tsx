import type { ComponentProps } from "react";

import { cn } from "../../components/ui/utils.js";
import { Icon } from "../../controls/icon.js";
import { Help } from "../../controls/panel.js";
import { Reading } from "../../controls/read-failure.js";
import { Count } from "../../tasks/sets-panel.js";

import type { Offered } from "./offered.js";
import { PickerTile } from "./set-list.js";
import { emptyText, type PickerSet, shownGroups, type View } from "./sets.js";

export type Unread = ComponentProps<typeof Reading>;

interface CardsProps {
  readonly picked: readonly Offered[];
  readonly onToggle: (id: string) => void;
}

interface Props extends CardsProps {
  readonly offered: readonly Offered[];
  readonly sets: readonly PickerSet[];
  readonly view: View;
  /** What is missing among what is offered, or may be old, since it was not read or could not be. */
  readonly unread: readonly Unread[];
}

/** The cards in view under their sets, and what of them is being read or could not be. */
export function Groups({ offered, sets, view, unread, ...cards }: Props) {
  const groups = shownGroups(offered, sets, view);
  return (
    <div className="flex flex-col gap-3 overflow-y-auto pr-1">
      {groups.map(({ set, items }) => (
        <section key={set.key} className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <PickerTile set={set} />
            <strong className="text-[13px]">{set.name}</strong>
            <Count count={items.length} />
          </div>
          {set.silent && <Help>Not answering{items.length > 0 && ", so these are the tools it had before"}</Help>}
          {items.length > 0 && cardGrid(items, cards)}
        </section>
      ))}
      {unread.map(each => (
        <Reading key={each.what} {...each} />
      ))}
      {unread.length === 0 && groups.length === 0 && <Help className="block">{emptyText(view.query)}</Help>}
    </div>
  );
}

const cardGrid = (items: readonly Offered[], { picked, onToggle }: CardsProps) => (
  <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-1.5">
    {items.map(item => (
      <Card
        key={item.id}
        item={item}
        picked={picked.includes(item)}
        onToggle={() => {
          onToggle(item.id);
        }}
      />
    ))}
  </div>
);

interface CardProps {
  readonly item: Offered;
  readonly picked: boolean;
  readonly onToggle: () => void;
}

function Card({ item: { target, title, line, writes, off }, picked, onToggle }: CardProps) {
  const sub = off ?? line;
  return (
    <button
      type="button"
      aria-pressed={picked}
      aria-label={(picked ? "Selected: " : "") + target + ", " + sub}
      disabled={off !== undefined}
      onClick={onToggle}
      className={cn(
        "flex min-h-[46px] w-full items-center gap-2 rounded-md border border-node bg-card px-[9px] py-[5px] text-left",
        "hover:border-ring disabled:bg-accent disabled:text-muted-foreground",
        picked && "border-2 border-draft bg-[#f3efff] px-2 py-1 hover:border-draft dark:bg-draft-fill",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex size-[18px] flex-none items-center justify-center rounded-sm border-[1.5px] border-input",
          picked && "border-draft text-draft",
        )}
      >
        {(picked || off?.startsWith("Already")) && <Icon name="check" className="size-3.5" />}
      </span>
      <span className="min-w-0 flex-1">
        <strong className="block truncate">{title}</strong>
        <span className={cn("block truncate text-[12.5px] text-muted-foreground", writes && "font-semibold text-warn")}>
          {sub}
        </span>
      </span>
    </button>
  );
}
