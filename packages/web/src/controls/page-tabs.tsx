import type { ComponentProps } from "react";

import { TabsList, TabsTrigger } from "../components/ui/tabs.js";
import { cn } from "../components/ui/utils.js";

/** The design's tab row: a rule under tabs of words in ink, the current one underlined, on shadcn's tabs. */
export function PageTabs({ className, ...props }: ComponentProps<typeof TabsList>) {
  return (
    <TabsList
      variant="line"
      className={cn(
        "h-auto w-full flex-wrap justify-start gap-0.5 rounded-none border-b border-rule p-0 group-data-[orientation=horizontal]/tabs:h-auto",
        className,
      )}
      {...props}
    />
  );
}

const tab =
  "h-auto min-h-10 flex-none rounded-none border-0 border-b-3 border-transparent px-3.5 @max-2xl:px-1.5 pt-0.5 pb-0 text-[14px] " +
  "font-normal text-foreground after:hidden focus-visible:border-transparent focus-visible:outline-solid " +
  "focus-visible:ring-0 data-[state=active]:border-foreground dark:text-foreground dark:group-data-[variant=line]/tabs-list:data-[state=active]:border-foreground";

/** One tab of the row. */
export function PageTab({ className, ...props }: ComponentProps<typeof TabsTrigger>) {
  return <TabsTrigger className={cn(tab, className)} {...props} />;
}
