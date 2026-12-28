import { Page, PageHeader } from "../controls/page-header.js";
import type { Unbuilt } from "../routes/hashes.js";

const titles: Readonly<Record<Unbuilt, string>> = {
  dashboard: "Dashboard",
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
