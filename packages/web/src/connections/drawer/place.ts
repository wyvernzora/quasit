import { useEffect, useState } from "react";

import type { LiveConnection } from "../entries.js";

/** Where the drawer is open: for a new connection or one as it is then, the focus in its Secret field or not. */
interface DrawerAt {
  readonly opened: LiveConnection | undefined;
  readonly toSecret: boolean;
  /** The connection whose page it was opened on, if not on the list. */
  readonly place: string | undefined;
}

/**
 * The drawer drawn, and how to open and close it: let go when the screen is left or another connection's page opened,
 * and until then drawn only at the place it was opened on, so that none hangs over another connection's page.
 */
export function useDrawer(active: boolean, connection: string | undefined) {
  const [drawer, setDrawer] = useState<DrawerAt>();
  useEffect(() => {
    setDrawer(undefined);
  }, [active, connection]);
  const open = (opened: LiveConnection | undefined, toSecret = false) => {
    setDrawer({ opened, toSecret, place: connection });
  };
  const close = () => {
    setDrawer(undefined);
  };
  return { shown: active && drawer?.place === connection ? drawer : undefined, open, close };
}
