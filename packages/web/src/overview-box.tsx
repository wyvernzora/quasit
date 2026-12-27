import { type ReactNode, useState } from "react";

import { cn } from "./components/ui/utils.js";
import { ConsoleButton } from "./console-button.js";
import { Icon } from "./icon.js";
import type { IconName } from "./icons.js";
import { cut } from "./overview.js";

interface BoxProps {
  readonly icon: IconName;
  readonly title: string;
  /** What the box stands for in full, as its tooltip, in place of its name and line. */
  readonly hint?: string;
  /** What it is, on the line under its name. */
  readonly sub: string;
  readonly href?: string;
  /** The task itself, set apart from the boxes around it. */
  readonly current?: boolean;
  /** A box for nothing, in muted text. */
  readonly muted?: boolean;
  /** A box whose line under its name warns. */
  readonly warns?: boolean;
}

/** One box of the overview, as the design draws its nodes: an icon, a name and what it is, a link when it leads on. */
export function Box({ icon, title, hint, sub, href, current, muted, warns }: BoxProps) {
  const className = cn(
    "flex h-[50px] w-full min-w-0 items-center gap-[9px] overflow-hidden rounded-md border border-node bg-card px-2.5 py-1.5 text-left",
    current && "border-2 border-foreground bg-node-current",
    muted && "text-muted-foreground",
    href !== undefined && "hover:border-ring",
  );
  const content = (
    <>
      <Icon name={icon} />
      <span className="min-w-0 flex-1">
        <strong className={cn("block truncate", current && "text-[15px]")}>{title}</strong>
        <span className={cn("block truncate text-[12.5px] text-muted-foreground", warns && "font-semibold text-warn")}>
          {sub}
        </span>
      </span>
    </>
  );
  return href === undefined ? (
    <div className={className} title={hint ?? title + ", " + sub}>
      {content}
    </div>
  ) : (
    <a href={href} className={className} title={hint ?? title + ", " + sub}>
      {content}
    </a>
  );
}

/** Boxes in a column that shows the first eight and a button for the rest, so many boxes do not push the page. */
export function BoxColumn<T>({
  items,
  render,
}: {
  readonly items: readonly T[];
  readonly render: (item: T) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const { shown, hidden } = cut(items, all);
  return (
    <>
      <ul className="flex flex-col gap-1.5">
        {shown.map((item, index) => (
          <li key={index}>{render(item)}</li>
        ))}
      </ul>
      {hidden > 0 && (
        <ConsoleButton
          small
          className="self-start"
          onClick={() => {
            setAll(true);
          }}
        >
          Show all {items.length}
        </ConsoleButton>
      )}
    </>
  );
}

/** The arrow from one column to the next, with what flows along it written above and below when there is any. */
export function Arrow({ above, below }: { readonly above?: string; readonly below?: string }) {
  return (
    <div aria-hidden="true" className="flex flex-col items-stretch justify-center gap-1 self-center px-2">
      {above && (
        <span className="max-w-[104px] self-center truncate rounded-sm border border-rule bg-code px-1.5 py-px font-mono text-[11.5px]">
          {above}
        </span>
      )}
      <span className="relative block h-0.5 bg-foreground">
        <span className="absolute top-[-5px] right-[-2px] border-y-[6px] border-l-[9px] border-y-transparent border-l-foreground" />
      </span>
      {below && <span className="self-center text-[11.5px] text-muted-foreground">{below}</span>}
    </div>
  );
}
