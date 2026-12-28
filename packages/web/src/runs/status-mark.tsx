import { cn } from "../components/ui/utils.js";
import { Icon } from "../controls/icon.js";

import { statusLook } from "./status.js";

interface Props {
  readonly status: string;
  /** Words in place of the status's, such as when a run started, the icon and colour still telling the status. */
  readonly text?: string;
  readonly className?: string;
}

/** A run's or a call's status as an icon and a word, so that it is never told by colour alone. */
export function RunStatus({ status, text, className }: Props) {
  const { icon, word, tone } = statusLook(status);
  return (
    <span className={cn("inline-flex items-center gap-1.5 font-semibold", tone, className)}>
      <Icon name={icon} />
      {text ?? word}
    </span>
  );
}
