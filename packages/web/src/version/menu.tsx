import { type KeyboardEvent, useState } from "react";

import { get } from "../api/client.js";
import { cn } from "../components/ui/utils.js";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui/popover.js";
import { type DraftState, loadDraft, useDraftState } from "../draft/store.js";
import { buttonWords } from "../draft/words.js";
import { usePoll } from "../reads/hooks.js";
import { Icon } from "../controls/icon.js";

import { VersionItems } from "./items.js";
import type { CommitAnswer } from "./commit.js";

/** Arrow keys, Home and End move between the menu's entries and a confirm's buttons, as in a menu. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=menuitem], [role=alertdialog] button")];
  const focused = items.indexOf(document.activeElement as HTMLElement);
  const next = { ArrowDown: focused + 1, ArrowUp: focused - 1, Home: 0, End: items.length - 1 }[event.key];
  if (next === undefined || items.length === 0) {
    return;
  }
  event.preventDefault();
  items[(next + items.length) % items.length]?.focus();
}

/**
 * The version the page shows, as a button that opens its menu: the commit the server runs, read from `GET /commit`
 * once when the page loads, or, while the draft has changes, the draft, in its violet with a dashed border, and how
 * many files it changes, or, while a write or a revert of it failed, that it is not stored. The draft is read again each
 * time the menu opens, and the menu stays within the window, its changes scrolling.
 */
export function VersionMenu() {
  const { data, error } = usePoll(() => get<CommitAnswer>("/commit"), 0, false, "commit");
  const draft = useDraftState();
  const [open, setOpen] = useState(false);
  const [opens, setOpens] = useState(0);
  if (error !== undefined) {
    return <span className="text-destructive">Version unknown: {error}</span>;
  }
  if (data === undefined) {
    return null;
  }
  return (
    <Popover
      open={open}
      onOpenChange={next => {
        setOpen(next);
        if (!next) {
          return;
        }
        setOpens(opens + 1);
        if (draft.status !== "off") {
          void loadDraft();
        }
      }}
    >
      {versionTrigger(buttonWords(draft, data))}
      {versionContent(data, draft, opens, () => {
        setOpen(false);
      })}
    </Popover>
  );
}

/** The button that opens the menu: the version shown, and under it how many files the draft changes or that it failed. */
function versionTrigger({ draft: changed, failed, label, sub }: ReturnType<typeof buttonWords>) {
  return (
    <PopoverTrigger
      aria-haspopup="menu"
      className={cn(
        "m-0 flex h-10 flex-none items-center gap-2 rounded-[10px] border border-field bg-card px-3 text-left",
        changed && "border-[1.5px] border-dashed border-draft-ink",
      )}
    >
      <Icon name={failed ? "failed" : "cap3"} className={cn(changed && "text-draft", failed && "text-bad")} />
      <span className="flex flex-col leading-[1.2]">
        <span className={cn("font-bold", changed && "text-draft-ink")}>{label}</span>
        {sub !== undefined && (
          <span className={cn("text-[12px]", failed ? "font-semibold text-bad" : "text-muted-foreground")}>{sub}</span>
        )}
      </span>
      <Icon name="chev" />
    </PopoverTrigger>
  );
}

/** The menu: the version's entries, read again each time it opens. */
function versionContent(answer: CommitAnswer, draft: DraftState, opens: number, onClose: () => void) {
  return (
    <PopoverContent
      role="menu"
      aria-label="Version"
      align="start"
      sideOffset={14}
      alignOffset={8}
      onKeyDown={moveFocus}
      className="flex max-h-[calc(var(--radix-popover-content-available-height)-12px)] w-[340px] flex-col rounded-lg border-field p-1.5 shadow-[0_14px_32px_rgba(15,17,21,.24),0_2px_6px_rgba(15,17,21,.12)] dark:bg-secondary dark:shadow-[0_14px_32px_rgba(0,0,0,.6)]"
    >
      <VersionItems answer={answer} draft={draft} opens={opens} close={onClose} />
    </PopoverContent>
  );
}
