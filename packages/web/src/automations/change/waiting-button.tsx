import type { ComponentProps } from "react";

import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";

/** As a disabled one, which it is not, since it would lose the focus. */
const waitingLook =
  "cursor-not-allowed border-disabled-border bg-disabled text-disabled-foreground hover:bg-disabled " +
  "focus-visible:border-disabled-border";

type Props = Omit<ComponentProps<typeof ConsoleButton>, "disabled" | "className"> & {
  /** Whether it cannot be pressed for now. */
  readonly isWaiting: boolean;
};

/** A button of what goes on for a while, which keeps the focus meanwhile. */
export const WaitingButton = ({ isWaiting, onClick, ...props }: Props) => (
  <ConsoleButton
    aria-disabled={isWaiting}
    className={cn(isWaiting && waitingLook)}
    onClick={isWaiting ? undefined : onClick}
    {...props}
  />
);
