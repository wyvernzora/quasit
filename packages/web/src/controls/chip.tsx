import type { ReactNode } from "react";

import { Badge } from "../components/ui/badge.js";
import { cn } from "../components/ui/utils.js";

import { Icon } from "./icon.js";
import type { IconName } from "./icons.js";

/** The design's chips: a muted label, a dashed note, success, a warning on its fill, and a draft's dashed violet. */
const tones = {
  mute: "text-muted-foreground",
  note: "border-dashed text-muted-foreground",
  ok: "text-ok",
  warn: "bg-warn-fill text-warn",
  draft: "border-dashed bg-draft-fill text-draft-ink",
} as const;

interface Props {
  readonly tone?: keyof typeof tones;
  readonly icon?: IconName;
  readonly className?: string;
  readonly children: ReactNode;
}

/** A small label with an icon, outlined in its own colour, on shadcn's badge. */
export function Chip({ tone = "mute", icon, className, children }: Props) {
  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-[5px] rounded-sm border-current px-2 py-0.5 text-[12.5px] font-semibold [&>svg]:size-[13px]",
        tones[tone],
        className,
      )}
    >
      {icon && <Icon name={icon} />}
      {children}
    </Badge>
  );
}
