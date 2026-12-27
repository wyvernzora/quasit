import {
  CircleAlert,
  CircleCheck,
  CircleDot,
  CirclePause,
  CircleSlash,
  CircleX,
  LoaderCircle,
  type LucideIcon,
  TriangleAlert,
} from "lucide-react";

import type { Starter } from "./tasks.js";

interface Look {
  readonly icon: LucideIcon;
  readonly word: string;
  readonly tone: string;
}

const runs: Readonly<Record<string, Look>> = {
  succeeded: { icon: CircleCheck, word: "Succeeded", tone: "text-ok" },
  failed: { icon: CircleX, word: "Failed", tone: "text-bad" },
  running: { icon: LoaderCircle, word: "Running", tone: "text-run" },
  cancelled: { icon: CircleSlash, word: "Cancelled", tone: "text-muted-foreground" },
  interrupted: { icon: CircleAlert, word: "Interrupted", tone: "text-warn" },
};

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

/** A run's status as an icon and a word, so that it is never told by colour alone. */
export function RunStatus({ status }: { readonly status: string }) {
  return <Mark look={runs[status] ?? { icon: CircleDot, word: status, tone: "" }} />;
}

/** "Off" or "Broken" for a workflow that starts nothing, as an icon and a word; nothing for one that is on. */
export function WorkflowState({ status }: { readonly status: Starter["status"] }) {
  const look = workflows[status];
  return look && <Mark look={look} />;
}
