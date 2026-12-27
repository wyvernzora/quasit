import { cn } from "./components/ui/utils.js";
import { Icon } from "./icon.js";
import type { IconName } from "./icons.js";
import type { Starter } from "./tasks.js";

interface Look {
  readonly icon: IconName;
  readonly word: string;
  readonly tone: string;
}

const runs: Readonly<Record<string, Look>> = {
  succeeded: { icon: "ok", word: "Succeeded", tone: "text-ok" },
  failed: { icon: "failed", word: "Failed", tone: "text-bad" },
  running: { icon: "running", word: "Running", tone: "text-run" },
  cancelled: { icon: "stopped", word: "Cancelled", tone: "text-muted-foreground" },
  interrupted: { icon: "broken", word: "Interrupted", tone: "text-warn" },
};

const workflows: Readonly<Record<Starter["status"], Look | undefined>> = {
  on: undefined,
  off: { icon: "off", word: "Off", tone: "text-muted-foreground" },
  broken: { icon: "broken", word: "Broken", tone: "text-warn" },
};

function Mark({ look: { icon, word, tone } }: { readonly look: Look }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 font-semibold", tone)}>
      <Icon name={icon} />
      {word}
    </span>
  );
}

/** A run's status as an icon and a word, so that it is never told by colour alone. */
export function RunStatus({ status }: { readonly status: string }) {
  return <Mark look={runs[status] ?? { icon: "info", word: status, tone: "" }} />;
}

/** "Off" or "Broken" for a workflow that starts nothing, as an icon and a word; nothing for one that is on. */
export function WorkflowState({ status }: { readonly status: Starter["status"] }) {
  const look = workflows[status];
  return look && <Mark look={look} />;
}
