import type { ComponentProps } from "react";

import { cn } from "../components/ui/utils.js";

/** A link in the console's text, underlined in the text colour, as the design draws one. */
export function TextLink({ className, ...props }: ComponentProps<"a">) {
  return <a className={cn("text-foreground underline underline-offset-2", className)} {...props} />;
}
