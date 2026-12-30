import type { ReactNode } from "react";

import { cn } from "../components/ui/utils.js";
import { Icon } from "../controls/icon.js";
import type { IconName } from "../controls/icons.js";
import { setHash } from "../routes/hashes.js";

import { setTile, taskSets } from "./sets.js";

interface RowContent {
  readonly tile: ReactNode;
  readonly text: string;
  readonly count: number;
}

interface RowProps extends RowContent {
  readonly href: string;
  readonly current: boolean;
  readonly depth: number;
  readonly label: string;
}

const tileClass =
  "inline-flex size-[22px] flex-none items-center justify-center rounded-[5px] text-[10.5px] font-bold tracking-[.02em]";

/** A tile with an icon, for what is no set. */
export const IconTile = ({ icon }: { readonly icon: IconName }) => (
  <span aria-hidden="true" className={tileClass + " bg-hairline text-foreground"}>
    <Icon name={icon} className="size-3.5" />
  </span>
);

/** The tile of a set, or of a folder of workflows. */
export function SetTile({ set }: { readonly set: string }) {
  const { monogram, colour } = setTile(set);
  return (
    <span aria-hidden="true" className={tileClass + " text-white"} style={{ background: colour }}>
      {monogram}
    </span>
  );
}

/** The tile of a connection: a set's letters, outlined. */
export const ConnectionTile = ({ name }: { readonly name: string }) => (
  <span aria-hidden="true" className={tileClass + " border-[1.5px] border-input bg-card text-foreground"}>
    {setTile(name).monogram}
  </span>
);

export const Count = ({ count }: { readonly count: number }) => (
  <span className="rounded-[9px] bg-hairline px-[7px] text-[12px] text-ink-2">{count}</span>
);

const rowClass =
  "flex min-h-8 w-full items-center gap-2 rounded-[5px] py-1 pr-2 hover:bg-accent aria-[current=true]:bg-selected aria-[current=true]:shadow-[inset_0_0_0_1.5px_var(--ring)]";

const rowContent = ({ tile, text, count }: RowContent, textClass = "") => (
  <>
    {tile}
    <span className={cn("min-w-0 flex-1", textClass)}>{text}</span>
    <Count count={count} />
  </>
);

/** One row of a tree: a link to the list narrowed to it, indented by its depth, with its tile and count. */
export function TreeRow({ href, current, depth, label, ...content }: RowProps) {
  return (
    <a
      href={href}
      aria-current={current ? "true" : undefined}
      aria-label={label}
      className={rowClass}
      style={{ paddingLeft: 8 + depth * 16 }}
    >
      {rowContent(content)}
    </a>
  );
}

interface ButtonProps extends Omit<RowProps, "href"> {
  readonly onClick: () => void;
}

/** One row of a tree that narrows what is beside it in place, cut to one line. */
export function TreeButton({ current, depth, label, onClick, ...content }: ButtonProps) {
  return (
    <button
      type="button"
      aria-current={current ? "true" : undefined}
      aria-label={label}
      className={rowClass + " text-left"}
      style={{ paddingLeft: 8 + depth * 18 }}
      onClick={onClick}
    >
      {rowContent(content, "truncate")}
    </button>
  );
}

/** The task sets the names make, as a tree under all tasks, each a link that narrows the list to it. */
export function TaskSetsPanel({ names, current }: { readonly names: readonly string[]; readonly current: string }) {
  return (
    <nav aria-label="Task sets" className="flex min-w-0 flex-col gap-0.5 rounded-lg border bg-card px-2 py-2.5">
      <h2 className="px-2 pb-1 text-[14px] font-bold">Task sets</h2>
      <TreeRow
        href={setHash("")}
        current={current === ""}
        depth={0}
        label={"All tasks, " + String(names.length)}
        tile={<IconTile icon="task" />}
        text="All tasks"
        count={names.length}
      />
      {taskSets(names).map(({ set, leaf, depth, count }) => (
        <TreeRow
          key={set}
          href={setHash(set)}
          current={current === set}
          depth={depth}
          label={"Task set " + set + ", " + String(count) + " tasks"}
          tile={<SetTile set={set} />}
          text={leaf}
          count={count}
        />
      ))}
    </nav>
  );
}
