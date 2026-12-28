import type { ComponentProps } from "react";

import { Button } from "../components/ui/button.js";
import { cn } from "../components/ui/utils.js";

/**
 * The design's buttons: plain; what applies at once, solid ink with its bolt; what goes into a draft, dashed violet;
 * publish, solid violet; a warning; a button that removes something, outlined in red; the one that confirms it, or
 * runs a test that writes for real, solid red; the one that runs a test, solid blue; and the one that starts a test
 * or pins what a run recorded, outlined in blue. Each keeps its border when focused and reads as disabled without
 * fading.
 */
const looks = {
  plain: "border-input bg-card text-foreground hover:bg-secondary focus-visible:border-input",
  now: "border-now bg-now text-now-foreground hover:bg-now/85 focus-visible:border-now",
  draft:
    "border-[1.5px] border-dashed border-draft bg-card text-draft-ink hover:bg-draft-fill focus-visible:border-draft",
  publish: "border-draft bg-draft text-now-foreground hover:bg-draft/90 focus-visible:border-draft",
  warning: "border-warn-border bg-warn-fill text-warn hover:bg-warn-fill focus-visible:border-warn-border",
  danger:
    "border-[#a11e14] bg-card text-[#a11e14] hover:bg-bad-fill focus-visible:border-[#a11e14] " +
    "dark:border-bad dark:text-bad dark:focus-visible:border-bad",
  risk: "border-bad bg-bad text-card hover:bg-bad/90 focus-visible:border-bad",
  go: "border-ring bg-ring text-card hover:bg-ring/90 focus-visible:border-ring",
  goOutline: "border-ring bg-card text-run hover:bg-selected focus-visible:border-ring",
} as const;

const base =
  "h-auto min-h-[34px] gap-[7px] rounded-md border px-[13px] py-0 text-[14px] font-normal has-[>svg]:px-[13px] " +
  "focus-visible:outline-solid focus-visible:ring-0 disabled:pointer-events-auto disabled:cursor-not-allowed " +
  "disabled:border-disabled-border disabled:bg-disabled disabled:text-disabled-foreground disabled:opacity-100";

const small = "min-h-[30px] px-[9px] text-[13px] has-[>svg]:px-[9px]";

type Props = Omit<ComponentProps<typeof Button>, "variant" | "size"> & {
  readonly look?: keyof typeof looks;
  readonly small?: boolean;
};

/** A button as the design draws it, on shadcn's button. */
export function ConsoleButton({ look = "plain", small: isSmall = false, className, ...props }: Props) {
  return <Button className={cn(base, looks[look], isSmall && small, className)} {...props} />;
}
