import { connectionNamed } from "../entries.js";
import type { Settings } from "../../settings/document.js";

import type { Opened } from "./save.js";

/** Where the drawer is open: for a new connection or one by its name, the focus in its Secret field or not. */
export interface DrawerAt {
  readonly editing: string | undefined;
  readonly toSecret: boolean;
  /** The connection whose page it was opened on, or "" for the list. */
  readonly place: string;
}

/**
 * The drawer drawn: the one open, only while the screen is shown at the place it was opened on, so that none hangs
 * over another connection's page.
 */
export const drawerShown = (drawer: DrawerAt | undefined, active: boolean, connection: string | undefined) =>
  drawer !== undefined && active && drawer.place === (connection ?? "") ? drawer : undefined;

/** The drawer's close: nothing while a save is in flight, so that its completion always finds its own drawer. */
export const closer = (saving: boolean, onClose: () => void) => () => {
  if (!saving) {
    onClose();
  }
};

/** The connection a drawer opens on: the entry the document holds for `editing`, none to add one. */
export function openedOn(settings: Settings | undefined, editing: string | undefined): Opened | undefined {
  const entry = editing === undefined ? undefined : connectionNamed(settings, editing);
  return editing !== undefined && entry ? { name: editing, entry } : undefined;
}
