import { useEffect, useState } from "react";

import { Page, PageHeader } from "../controls/page-header.js";
import { connectionHash, type Route } from "../routes/hashes.js";
import { TextLink } from "../controls/text-link.js";
import type { SettingsStore } from "../settings/use-document.js";
import { ViewBoundary } from "../shell/view-boundary.js";

import { ConnectionDrawer } from "./drawer/view.js";
import { ConnectionList } from "./list.js";
import { ConnectionPage } from "./page/view.js";
import { connectionNamed } from "./entries.js";
import { type DrawerAt, drawerShown } from "./drawer/place.js";
import { useConnectionReads } from "./use-reads.js";

interface Props {
  /** Whether the screen is shown; opening it, or another connection's page, reads what it shows again. */
  readonly active: boolean;
  readonly at: Route;
  readonly settings: SettingsStore;
}

/**
 * The connections: the list, which stays mounted under a connection's page, the page the route names, and the drawer
 * that adds or edits one. The drawer is let go when the screen is left or another connection's page opened, so coming
 * back opens none.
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
  const { answer } = settings.state;
  const entry = at.connection === undefined ? undefined : connectionNamed(answer?.settings, at.connection);
  return (
    <>
      <div hidden={at.connection !== undefined}>
        <ConnectionList
          settings={settings}
          reads={reads}
          onAdd={() => {
            open(undefined);
          }}
        />
      </div>
      {at.connection !== undefined && entry === undefined && (
        <Page label={"Connection " + at.connection}>
          <PageHeader title={answer ? "Connection not found" : "Connection " + at.connection} />
          <p>
            {answer
              ? "The settings have no connection named " + at.connection + ". "
              : settings.state.error === undefined
                ? "Reading the connections… "
                : "The settings could not be read: " + settings.state.error + ". "}
            <TextLink href={connectionHash()}>Back to the connections</TextLink>
          </p>
        </Page>
      )}
      {at.connection !== undefined && entry !== undefined && (
        <ConnectionPage
          key={at.connection}
          name={at.connection}
          entry={entry}
          settings={settings}
          reads={reads}
          onEdit={toSecret => {
            open(at.connection, toSecret);
          }}
        />
      )}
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
