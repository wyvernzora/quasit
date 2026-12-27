import { Boxes, Braces, List, type LucideIcon, Workflow } from "lucide-react";

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "./components/ui/sidebar.js";
import type { Route } from "./route.js";

interface Section {
  readonly view: Route["view"];
  readonly label: string;
  readonly icon: LucideIcon;
}

/** One entry for each screen the page has, in the order the console lists them. */
const sections: readonly Section[] = [
  { view: "workflows", label: "Workflows", icon: Workflow },
  { view: "tasks", label: "Tasks", icon: Braces },
  { view: "runs", label: "Runs", icon: List },
];

/**
 * The console's sections, which fold to their icons. Each is a link to its address, so it can also open in a new tab,
 * and the one in view is marked as the current page.
 */
export function ConsoleSidebar({ view }: { readonly view: Route["view"] }) {
  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <div className="flex h-8 items-center gap-2 px-2 font-semibold">
          <Boxes className="size-4 shrink-0" aria-hidden />
          <span className="truncate">Quasit</span>
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu>
            {sections.map(({ view: section, label, icon: Icon }) => (
              <SidebarMenuItem key={section}>
                <SidebarMenuButton asChild isActive={section === view} tooltip={label}>
                  <a href={"#" + section} aria-current={section === view ? "page" : undefined}>
                    <Icon aria-hidden />
                    <span>{label}</span>
                  </a>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
    </Sidebar>
  );
}
