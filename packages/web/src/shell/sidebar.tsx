import { useState } from "react";

import { cn } from "../components/ui/utils.js";
import { useIsPhone, useStored } from "../reads/hooks.js";
import { Icon } from "../controls/icon.js";
import type { IconName } from "../controls/icons.js";
import type { Route } from "../routes/hashes.js";
import { isBoolean } from "../reads/stored.js";
import { useAttentionCount } from "../notifications/use-attention.js";

import { foldToggle, row } from "./fold-toggle.js";

interface Section {
  readonly view: Route["view"];
  readonly label: string;
  readonly icon: IconName;
}

/** The console's sections, in the design's order with its icons. */
const sections: readonly Section[] = [
  { view: "dashboard", label: "Dashboard", icon: "dash" },
  { view: "notifications", label: "Notifications", icon: "bell" },
  { view: "automations", label: "Automations", icon: "wf" },
  { view: "tasks", label: "Tasks", icon: "task" },
  { view: "runs", label: "Runs", icon: "runs" },
  { view: "connections", label: "Connections", icon: "conn" },
  { view: "settings", label: "Settings", icon: "gear" },
];

/** The product's mark: a Q drawn in the sidebar's white. */
const mark = (
  <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" className="flex-none fill-none stroke-white">
    <path d="M11 3a8 8 0 1 0 5.6 13.7" strokeWidth="2.4" strokeLinecap="round" />
    <path d="M13.5 13.5l5.5 5.5" strokeWidth="2.4" strokeLinecap="round" />
    <circle cx="11" cy="11" r="2.6" className="fill-white stroke-none" />
  </svg>
);

/**
 * The console's sections, dark in either colour scheme. Each is a link to its address, so it can also open in a new
 * tab, and the one in view is marked as the current page. It folds to its icons, and stays folded across a reload. On a
 * phone it is folded at first each time, and again once a section was chosen.
 */
export function ConsoleSidebar({ view }: { readonly view: Route["view"] }) {
  const kept = useStored("quasit.sidebar.folded", false, isBoolean);
  const onPhone = useState(true);
  const [folded, setFolded] = useIsPhone() ? onPhone : kept;
  const attention = useAttentionCount();
  return (
    <nav
      aria-label="Console"
      className={cn(
        "surround flex flex-none flex-col gap-0.5 overflow-y-auto px-2.5 py-3.5 text-sidebar-foreground",
        folded ? "w-[60px]" : "w-[196px]",
      )}
    >
      <div className="flex items-center gap-2.5 px-2.5 pt-1 pb-4 text-white">
        {mark}
        {!folded && <span className="text-[18px] font-bold tracking-[-0.01em]">Quasit</span>}
      </div>
      {sections.map(section =>
        sectionLink(section, {
          ...{ view, folded, count: section.view === "notifications" ? attention : 0 },
          onPick: () => {
            onPhone[1](true);
          },
        }),
      )}
      <div className="flex-1" />
      {foldToggle(folded, setFolded)}
    </nav>
  );
}

interface LinkProps {
  readonly view: Route["view"];
  readonly folded: boolean;
  readonly count: number;
  readonly onPick: () => void;
}

/** A section's link, marked while in view, folded to its icon, with the count of what needs attention there if there is any. */
function sectionLink({ view: section, label, icon }: Section, { view, folded, count, onPick }: LinkProps) {
  return (
    <a
      key={section}
      href={"#" + section}
      onClick={onPick}
      aria-label={label + (count > 0 ? " " + String(count) : "")}
      aria-current={section === view ? "page" : undefined}
      className={cn(
        row,
        section === view ? "bg-sidebar-accent font-bold text-sidebar-accent-foreground" : "hover:bg-sidebar-hover",
      )}
    >
      <Icon name={icon} />
      {!folded && <span>{label}</span>}
      {!folded && count > 0 && (
        <span className="ml-auto rounded-[9px] bg-sidebar-primary px-[7px] py-px text-[11.5px] text-sidebar-primary-foreground">
          {count}
        </span>
      )}
    </a>
  );
}
