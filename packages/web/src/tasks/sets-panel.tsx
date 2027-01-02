import type { ReactNode } from "react";

import { Icon } from "../controls/icon.js";
import type { IconName } from "../controls/icons.js";
import { setHash } from "../routes/hashes.js";

import { type setRows, setText, setTile } from "./sets.js";

interface RowProps {
  readonly tile: ReactNode;
  readonly text: string;
  readonly count: number;
  readonly current: boolean;
}

const tileClass =
  "inline-flex size-[22px] flex-none items-center justify-center rounded-[5px] text-[10.5px] font-bold tracking-[.02em]";

/** A tile with an icon, for what is no set. */
export const IconTile = ({ icon }: { readonly icon: IconName }) => (
  <span aria-hidden="true" className={tileClass + " bg-hairline text-foreground"}>
    <Icon name={icon} className="size-3.5" />
  </span>
);

/** The tile of a set by what it is called. */
export function SetTile({ name }: { readonly name: string }) {
  const { monogram, colour } = setTile(name);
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

const rowProps = ({ text, count, current }: RowProps) => ({
  "aria-current": current ? ("true" as const) : undefined,
  "aria-label": text + ", " + String(count),
  className:
    "flex min-h-8 w-full items-center gap-2 rounded-[5px] px-2 py-1 text-left hover:bg-accent aria-[current=true]:bg-selected aria-[current=true]:shadow-[inset_0_0_0_1.5px_var(--ring)]",
});

const rowContent = ({ tile, text, count }: RowProps) => (
  <>
    {tile}
    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{text}</span>
    <Count count={count} />
  </>
);

/** One set of a list that narrows what is beside it in place. */
export const SetButton = ({ onClick, ...row }: RowProps & { readonly onClick: () => void }) => (
  <button type="button" {...rowProps(row)} onClick={onClick}>
    {rowContent(row)}
  </button>
);

/** One set of a list, a link to the address that narrows what is beside it. */
const SetLink = ({ href, ...row }: RowProps & { readonly href: string }) => (
  <a href={href} {...rowProps(row)}>
    {rowContent(row)}
  </a>
);

interface PanelProps {
  /** The list that the sets are of. */
  readonly view: "tasks" | "workflows";
  readonly sets: ReturnType<typeof setRows>;
  /** How many things are in the whole list. */
  readonly total: number;
  /** The address of the set that the list is narrowed to, none for all. */
  readonly current: string | undefined;
}

/** All of a list, then its sets, each a link that narrows the list to it. */
export const SetsPanel = ({ view, sets, total, current }: PanelProps) => (
  <nav aria-label="Sets" className="flex min-w-0 flex-col gap-0.5 rounded-lg border bg-card px-2 py-2.5">
    <h2 className="px-2 pb-1 text-[14px] font-bold">Sets</h2>
    <SetLink
      href={setHash(view)}
      current={current === undefined}
      tile={<IconTile icon={view === "tasks" ? "task" : "wf"} />}
      text={"All " + view}
      count={total}
    />
    {sets.map(({ setId, name, count }) => (
      <SetLink
        key={setId ?? ""}
        href={setHash(view, setId)}
        current={current === (setId ?? "")}
        tile={<SetTile name={setText(name)} />}
        text={setText(name)}
        count={count}
      />
    ))}
  </nav>
);
