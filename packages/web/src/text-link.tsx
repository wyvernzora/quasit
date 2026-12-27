import type { ComponentProps } from "react";

import { cn } from "./components/ui/utils.js";

/** A link in the console's text, underlined on hover and ringed when focused from the keyboard. */
export function TextLink({ className, ...props }: ComponentProps<"a">) {
  return (
    <a
      className={cn(
        "rounded-sm underline decoration-muted-foreground/50 underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
        className,
      )}
      {...props}
    />
  );
}
