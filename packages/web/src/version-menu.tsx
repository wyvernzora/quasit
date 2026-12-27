import { type KeyboardEvent, useState } from "react";

import { get } from "./api.js";
import { Popover, PopoverContent, PopoverTrigger } from "./components/ui/popover.js";
import { usePoll } from "./hooks.js";
import { Icon } from "./icon.js";
import { type CommitAnswer, versionText } from "./version.js";

/** Arrow keys, Home and End move between the menu's entries, as in a menu. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitemradio]")];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
  if (next === undefined || items.length === 0) return;
  event.preventDefault();
  items[(next + items.length) % items.length]?.focus();
}

/**
 * The version in view, read from `GET /commit` once when the page loads, as a button that opens the menu of versions
 * to view. The only one is the one the server runs, which is current.
 */
export function VersionMenu() {
  const { data, error } = usePoll(() => get<CommitAnswer>("/commit"), 0, false, "commit");
  const [open, setOpen] = useState(false);
  if (error !== undefined) return <span className="text-destructive">Version unknown: {error}</span>;
  if (data === undefined) return null;
  const { label, commit, runs } = versionText(data);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-haspopup="menu"
        className="m-0 flex h-10 flex-none items-center gap-2 rounded-[10px] border border-field bg-card px-3 text-left"
      >
        <Icon name="cap3" />
        <span className="flex flex-col leading-[1.2]">
          <span className="font-bold">{label}</span>
          {commit !== undefined && <span className="text-[12px] text-muted-foreground">{commit}</span>}
        </span>
        <Icon name="chev" />
      </PopoverTrigger>
      <PopoverContent
        role="menu"
        aria-label="Version in view"
        align="start"
        sideOffset={14}
        alignOffset={8}
        onKeyDown={moveFocus}
        className="w-[340px] rounded-lg border-field p-1.5 shadow-[0_14px_32px_rgba(15,17,21,.24),0_2px_6px_rgba(15,17,21,.12)] dark:bg-secondary dark:shadow-[0_14px_32px_rgba(0,0,0,.6)]"
      >
        <div className="px-2.5 pt-1.5 pb-2 text-[12.5px] text-muted-foreground">
          The version you view, edit and test. {runs}
        </div>
        <button
          type="button"
          role="menuitemradio"
          aria-checked="true"
          aria-current="true"
          className="flex w-full items-start gap-2.5 rounded-md bg-selected px-2.5 py-2 text-left dark:bg-sidebar-hover"
          onClick={() => {
            setOpen(false);
          }}
        >
          <Icon name="cap3" className="mt-0.5" />
          <span>
            <span className="block font-bold">{label}</span>
            {commit !== undefined && <span className="block text-[12.5px] text-muted-foreground">{commit}</span>}
          </span>
        </button>
      </PopoverContent>
    </Popover>
  );
}
