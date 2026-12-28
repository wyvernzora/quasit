import type { ComponentProps, ReactNode } from "react";

import { Card } from "../components/ui/card.js";
import { cn } from "../components/ui/utils.js";

/** A white panel with a hairline border, as the design groups a screen's parts, on shadcn's card. */
export function Panel({ className, ...props }: ComponentProps<typeof Card>) {
  return <Card className={cn("min-w-0 gap-2.5 rounded-lg px-4 py-3.5 shadow-none", className)} {...props} />;
}

/** A panel's heading. */
export function PanelTitle({ className, ...props }: ComponentProps<"h2">) {
  return <h2 className={cn("text-[16px] font-bold", className)} {...props} />;
}

/** A muted line of help beside or under a heading. */
export function Help({ className, ...props }: ComponentProps<"span">) {
  return <span className={cn("text-[12.5px] text-muted-foreground", className)} {...props} />;
}

interface NoteProps {
  readonly title: string;
  readonly alert?: boolean;
  readonly children?: string | undefined;
  /** A button under the words that does what they suggest. */
  readonly action?: ReactNode;
}

/** What stands in for a table: a panel with a line in bold and, below it, what to do; an alert for a failure. */
export function Note({ title, alert = false, children, action }: NoteProps) {
  return (
    <Panel role={alert ? "alert" : undefined} className="items-start px-5 py-[22px]">
      <strong className="text-[16px]">{title}</strong>
      {children && <span className="max-w-[70ch] text-ink-2">{children}</span>}
      {action}
    </Panel>
  );
}
