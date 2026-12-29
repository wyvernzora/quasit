import type { ReactNode } from "react";

import { cn } from "../components/ui/utils.js";
import { Icon } from "../controls/icon.js";
import type { IconName } from "../controls/icons.js";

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
  /** A box for something the draft changes, dashed in its violet. */
  readonly drafted?: boolean;
  /** A box for something granted and never called, dashed in amber. */
  readonly uncalled?: boolean;
}

/** One box of the overview, as the design draws its nodes: an icon, a name and what it is, a link when it leads on. */
export function Box(props: BoxProps) {
  const { title, hint, sub, href, onClick } = props;
  const className = boxClass(props);
  const content = boxContent(props);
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

/** The box's look: set apart, muted, broken, changed, never called, or answering the pointer when it leads on. */
function boxClass({ current, muted, bad, drafted, uncalled, href, onClick }: BoxProps) {
  return cn(
    "flex h-[50px] w-full min-w-0 items-center gap-[9px] overflow-hidden rounded-md border border-node bg-card px-2.5 py-1.5 text-left",
    current && "border-2 border-foreground bg-node-current",
    muted && "text-muted-foreground",
    bad && "border-warn-border bg-warn-fill",
    drafted && "border-dashed border-draft",
    uncalled && "border-[1.5px] border-dashed border-warn-border bg-row-bad",
    (href !== undefined || onClick) && "hover:border-ring",
  );
}

/** The box's icon, name and the line under it. */
function boxContent({ icon, title, sub, current, warns, uncalled }: BoxProps) {
  return (
    <>
      <Icon name={icon} {...(uncalled && { className: "text-warn-border" })} />
      <span className="min-w-0 flex-1">
        <strong className={cn("block truncate", current && "text-[15px]")}>{title}</strong>
        <span className={cn("block truncate text-[12.5px] text-muted-foreground", warns && "font-semibold text-warn")}>
          {sub}
        </span>
      </span>
    </>
  );
}
