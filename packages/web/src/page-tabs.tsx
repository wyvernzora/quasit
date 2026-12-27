import type { ComponentProps } from "react";

import { TabsList, TabsTrigger } from "./components/ui/tabs.js";
import { cn } from "./components/ui/utils.js";

/** The design's tab row: a rule under tabs of muted words, the current one in ink and underlined, on shadcn's tabs. */
export function PageTabs({ className, ...props }: ComponentProps<typeof TabsList>) {
  return (
    <TabsList
      variant="line"
      className={cn(
        "h-auto w-full justify-start gap-0.5 rounded-none border-b border-rule p-0 group-data-[orientation=horizontal]/tabs:h-auto",
        className,
      )}
      {...props}
    />
  );
}

const tab =
  "h-auto min-h-10 flex-none rounded-none border-0 border-b-3 border-transparent px-3.5 pt-0.5 pb-0 text-[14px] " +
  "font-semibold text-muted-foreground after:hidden hover:text-foreground focus-visible:border-transparent " +
  "focus-visible:outline-solid focus-visible:ring-0 data-[state=active]:border-foreground " +
  "data-[state=active]:text-foreground dark:text-muted-foreground dark:data-[state=active]:border-foreground";

/** One tab of the row. */
export function PageTab({ className, ...props }: ComponentProps<typeof TabsTrigger>) {
  return <TabsTrigger className={cn(tab, className)} {...props} />;
}
