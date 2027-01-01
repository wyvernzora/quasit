import { cn } from "../components/ui/utils.js";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover.js";
import { Icon } from "../controls/icon.js";
import { workspace } from "../saved/workspace.js";

import { useChangedTasks } from "./changed-tasks.js";
import { VersionItems } from "./items.js";
import { liveVersion } from "./live-version.js";
import { buttonWords, type Shown } from "./words.js";

/**
 * The version the page shows, as a button that opens more of it: what is live, or, while the draft has changes, the
 * draft, in its violet with a dashed border, and how many tasks it changes. What opens stays within the window.
 */
export function VersionMenu() {
  const { value: version, error } = liveVersion.useSnapshot();
  const { error: workspaceError } = workspace.useSnapshot();
  const changed = useChangedTasks();
  const unread = error ?? workspaceError;
  if (version === undefined) {
    return unread === undefined ? null : <span className="text-destructive">Version unknown: {unread}</span>;
  }
  const shown = { version, changed, unread };
  return (
    <Popover>
      {versionTrigger(buttonWords(shown, Date.now()))}
      {versionContent(shown)}
    </Popover>
  );
}

/** The button: the version shown, and under it how many tasks the draft changes or that it was not read. */
function versionTrigger({ isDraft, isFailed, label, sub }: ReturnType<typeof buttonWords>) {
  return (
    <PopoverTrigger
      className={cn(
        "m-0 flex h-10 flex-none items-center gap-2 rounded-[10px] border border-field bg-card px-3 text-left",
        isDraft && "border-[1.5px] border-dashed border-draft-ink",
      )}
    >
      <Icon
        name={isFailed ? "failed" : "cap3"}
        className={cn(isDraft && "text-draft", isFailed && "text-destructive")}
      />
      <span className="flex flex-col leading-[1.2]">
        <span className={cn("font-bold", isDraft && "text-draft-ink")}>{label}</span>
        <span className={cn("text-[12px]", isFailed ? "font-semibold text-destructive" : "text-muted-foreground")}>
          {sub}
        </span>
      </span>
      <Icon name="chev" />
    </PopoverTrigger>
  );
}

function versionContent(shown: Shown) {
  return (
    <PopoverContent
      aria-label="Version"
      align="start"
      sideOffset={14}
      alignOffset={8}
      className="flex max-h-[calc(var(--radix-popover-content-available-height)-12px)] w-[340px] flex-col rounded-lg border-field p-1.5 shadow-[0_14px_32px_rgba(15,17,21,.24),0_2px_6px_rgba(15,17,21,.12)] dark:bg-secondary dark:shadow-[0_14px_32px_rgba(0,0,0,.6)]"
    >
      <VersionItems {...shown} />
    </PopoverContent>
  );
}
