import { cn } from "./components/ui/utils.js";
import { Icon } from "./icon.js";
import type { IconName } from "./icons.js";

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
