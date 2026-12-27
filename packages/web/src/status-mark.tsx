import { cn } from "./components/ui/utils.js";
import { Icon } from "./icon.js";
import { statusLook } from "./run-status.js";

/** A run's or a call's status as an icon and a word, so that it is never told by colour alone. */
export function RunStatus({ status, className }: { readonly status: string; readonly className?: string }) {
  const { icon, word, tone } = statusLook(status);
  return (
    <span className={cn("inline-flex items-center gap-1.5 font-semibold", tone, className)}>
      <Icon name={icon} />
      {word}
    </span>
  );
}
