import { badgeText } from "../notifications/attention.js";
import { cn } from "../components/ui/utils.js";
import { useStored } from "../reads/hooks.js";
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
  { view: "workflows", label: "Workflows", icon: "wf" },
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

interface Props {
  readonly view: Route["view"];
  /** How many problems the server reports, which the Notifications entry counts with the failed runs. */
  readonly problems: number;
}

/**
 * The console's sections, dark in either colour scheme. Each is a link to its address, so it can also open in a new
 * tab, and the one in view is marked as the current page. It folds to its icons, and stays folded across a reload.
 */
export function ConsoleSidebar({ view, problems }: Props) {
  const [folded, setFolded] = useStored("quasit.sidebar.folded", false, isBoolean);
  const badge = badgeText(useAttentionCount(problems));
  return (
    <nav
      aria-label="Console"
      className={cn(
        "surround flex flex-none flex-col gap-0.5 px-2.5 py-3.5 text-sidebar-foreground",
        folded ? "w-[60px]" : "w-[196px]",
      )}
    >
      <div className="flex items-center gap-2.5 px-2.5 pt-1 pb-4 text-white">
        {mark}
        {!folded && <span className="text-[18px] font-bold tracking-[-0.01em]">Quasit</span>}
      </div>
      {sections.map(section => sectionLink(section, { view, folded, badge }))}
      <div className="flex-1" />
      {foldToggle(folded, setFolded)}
    </nav>
  );
}

/** A section's link, marked while in view, folded to its icon, Notifications with its badge. */
function sectionLink(
  { view: section, label, icon }: Section,
  {
    view,
    folded,
    badge,
  }: { readonly view: Route["view"]; readonly folded: boolean; readonly badge: string | undefined },
) {
  return (
    <a
      key={section}
      href={"#" + section}
      aria-label={label}
      aria-current={section === view ? "page" : undefined}
      className={cn(
        row,
        section === view ? "bg-sidebar-accent font-bold text-sidebar-accent-foreground" : "hover:bg-sidebar-hover",
      )}
    >
      <Icon name={icon} />
      {!folded && <span>{label}</span>}
      {!folded && section === "notifications" && badge !== undefined && (
        <span className="ml-auto rounded-[9px] bg-sidebar-primary px-[7px] py-px text-[11.5px] text-sidebar-primary-foreground">
          {badge}
        </span>
      )}
    </a>
  );
}
