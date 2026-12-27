import { Page, PageHeader } from "./page-header.js";
import type { Unbuilt } from "./route.js";

const titles: Readonly<Record<Unbuilt, string>> = {
  dashboard: "Dashboard",
  notifications: "Notifications",
  connections: "Connections",
  settings: "Settings",
};

/** A screen the console lists but does not have yet: its title, and that it is not built. */
export function UnbuiltView({ screen }: { readonly screen: Unbuilt }) {
  return (
    <Page label={titles[screen]}>
      <PageHeader title={titles[screen]} />
      <p>This screen is not built yet.</p>
    </Page>
  );
}
