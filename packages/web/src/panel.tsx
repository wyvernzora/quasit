import type { ComponentProps } from "react";

import { Card } from "./components/ui/card.js";
import { cn } from "./components/ui/utils.js";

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
