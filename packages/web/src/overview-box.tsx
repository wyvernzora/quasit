import { type ReactNode, useState } from "react";

import { Button } from "./components/ui/button.js";
import { cn } from "./components/ui/utils.js";
import { Icon } from "./icon.js";
import type { IconName } from "./icons.js";
import { cut } from "./overview.js";

interface BoxProps {
  readonly icon: IconName;
  readonly title: string;
  readonly href?: string;
  /** The task itself, set apart from the boxes around it. */
  readonly current?: boolean;
  readonly children?: ReactNode;
}

/** One box of the overview: an icon, a name and what it is, as a link when it leads somewhere. */
export function Box({ icon, title, href, current, children }: BoxProps) {
  const className = cn(
    "flex min-w-0 items-start gap-3 rounded-md border bg-card p-3 text-sm",
    current && "border-2 border-foreground/40 bg-muted",
    href !== undefined && "outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
  );
  const content = (
    <>
      <Icon name={icon} className="mt-0.5 text-muted-foreground" />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-mono font-medium" title={title}>
          {title}
        </span>
        <span className="flex flex-col text-xs text-muted-foreground">{children}</span>
      </span>
    </>
  );
  return href === undefined ? (
    <div className={className}>{content}</div>
  ) : (
    <a href={href} className={className}>
      {content}
    </a>
  );
}

interface GroupProps<T> {
  readonly title: string;
  /** Whether the group shows its title, which the overview otherwise shows above its column. */
  readonly heading?: boolean;
  /** What the group says when it holds nothing. */
  readonly empty: string;
  readonly items: readonly T[];
  readonly render: (item: T) => ReactNode;
}

/** A titled group of boxes that shows the first eight and a button for the rest, so many boxes do not push the page. */
export function BoxGroup<T>({ title, heading = false, empty, items, render }: GroupProps<T>) {
  const [all, setAll] = useState(false);
  const { shown, hidden } = cut(items, all);
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={title}>
      {heading && <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>}
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {shown.map((item, index) => (
            <li key={index}>{render(item)}</li>
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <Button
          variant="outline"
          size="sm"
          className="m-0 self-start"
          onClick={() => {
            setAll(true);
          }}
        >
          Show all {items.length}
        </Button>
      )}
    </section>
  );
}
