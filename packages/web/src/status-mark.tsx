import { CirclePause, type LucideIcon, TriangleAlert } from "lucide-react";

import type { Starter } from "./tasks.js";

interface Look {
  readonly icon: LucideIcon;
  readonly word: string;
  readonly tone: string;
}

const workflows: Readonly<Record<Starter["status"], Look | undefined>> = {
  on: undefined,
  off: { icon: CirclePause, word: "Off", tone: "text-muted-foreground" },
  broken: { icon: TriangleAlert, word: "Broken", tone: "text-bad" },
};

function Mark({ look: { icon: Icon, word, tone } }: { readonly look: Look }) {
  return (
    <span className={"inline-flex items-center gap-1 " + tone}>
      <Icon className="size-4 shrink-0" aria-hidden />
      {word}
    </span>
  );
}

/** "Off" or "Broken" for a workflow that starts nothing, as an icon and a word; nothing for one that is on. */
export function WorkflowState({ status }: { readonly status: Starter["status"] }) {
  const look = workflows[status];
  return look && <Mark look={look} />;
}
