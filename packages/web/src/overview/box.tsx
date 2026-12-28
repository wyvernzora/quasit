import { type ReactNode, useState } from "react";

import { cn } from "../components/ui/utils.js";
import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import type { IconName } from "../controls/icons.js";

import { cut } from "./bindings.js";

interface BoxProps {
  readonly icon: IconName;
  readonly title: string;
  /** What the box stands for in full, as its tooltip, in place of its name and line. */
  readonly hint?: string;
  /** What it is, on the line under its name. */
  readonly sub: ReactNode;
  readonly href?: string;
  /** What a box that leads nowhere does when pressed, when it does anything. */
  readonly onClick?: () => void;
  /** The task itself, set apart from the boxes around it. */
  readonly current?: boolean;
  /** A box for nothing, in muted text. */
  readonly muted?: boolean;
  /** A box whose line under its name warns. */
  readonly warns?: boolean;
  /** A box for something broken, filled in amber. */
  readonly bad?: boolean;
}

/** One box of the overview, as the design draws its nodes: an icon, a name and what it is, a link when it leads on. */
export function Box({ icon, title, hint, sub, href, onClick, current, muted, warns, bad }: BoxProps) {
  const className = cn(
    "flex h-[50px] w-full min-w-0 items-center gap-[9px] overflow-hidden rounded-md border border-node bg-card px-2.5 py-1.5 text-left",
    current && "border-2 border-foreground bg-node-current",
    muted && "text-muted-foreground",
    bad && "border-warn-border bg-warn-fill",
    (href !== undefined || onClick) && "hover:border-ring",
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
  const tip = hint ?? (typeof sub === "string" ? title + ", " + sub : title);
  if (href !== undefined) {
    return (
      <a href={href} className={className} title={tip}>
        {content}
      </a>
    );
  }
  return onClick ? (
    <button type="button" className={className} title={tip} onClick={onClick}>
      {content}
    </button>
  ) : (
    <div className={className} title={tip}>
      {content}
    </div>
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
