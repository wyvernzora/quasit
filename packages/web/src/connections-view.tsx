import { ConnectionList } from "./connection-list.js";
import type { Route } from "./route.js";
import { useConnectionReads } from "./use-connection-reads.js";
import type { SettingsStore } from "./use-settings.js";
import { ViewBoundary } from "./view-boundary.js";

interface Props {
  /** Whether the screen is shown; opening it, or another connection's page, reads what it shows again. */
  readonly active: boolean;
  readonly at: Route;
  readonly settings: SettingsStore;
}

/**
 * The connections: the list, read again each time it is opened.
 */
function ConnectionsView({ active, at, settings }: Props) {
  const reads = useConnectionReads(settings, active ? (at.connection ?? "") : undefined);
  return <ConnectionList settings={settings} reads={reads} />;
}

/** The connections in the console's main area: hidden while another screen is shown, with an error boundary of their own. */
export function ConnectionsScreen(props: Props) {
  return (
    <div hidden={!props.active}>
      <ViewBoundary at={location.hash}>
        <ConnectionsView {...props} />
      </ViewBoundary>
    </div>
  );
}
