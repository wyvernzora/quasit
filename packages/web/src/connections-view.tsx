import { useEffect, useState } from "react";

import { ConnectionDrawer } from "./connection-drawer.js";
import { ConnectionList } from "./connection-list.js";
import { type DrawerAt, drawerShown } from "./drawer-place.js";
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
 * The connections: the list, and the drawer that adds or edits one. The drawer is let go when the screen is left or
 * another connection's page opened, so coming back opens none.
 */
function ConnectionsView({ active, at, settings }: Props) {
  const reads = useConnectionReads(settings, active ? (at.connection ?? "") : undefined);
  const [drawer, setDrawer] = useState<DrawerAt>();
  useEffect(() => {
    setDrawer(undefined);
  }, [active, at.connection]);
  const open = (editing: string | undefined, toSecret = false) => {
    setDrawer({ editing, toSecret, place: at.connection ?? "" });
  };
  const shown = drawerShown(drawer, active, at.connection);
  const close = () => {
    setDrawer(undefined);
  };
  return (
    <>
      <ConnectionList
        settings={settings}
        reads={reads}
        onAdd={() => {
          open(undefined);
        }}
      />
      {shown && (
        <ConnectionDrawer
          editing={shown.editing}
          toSecret={shown.toSecret}
          settings={settings}
          reads={reads}
          onClose={close}
        />
      )}
    </>
  );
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
