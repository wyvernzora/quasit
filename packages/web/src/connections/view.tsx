import { useEffect } from "react";

import { Page, PageHeader } from "../controls/page-header.js";
import { connectionHash, type Route } from "../routes/hashes.js";
import { TextLink } from "../controls/text-link.js";
import { connectionAt, settings } from "../saved/settings.js";
import { ViewBoundary } from "../shell/view-boundary.js";

import { ConnectionDrawer } from "./drawer/view.js";
import { ConnectionList } from "./list.js";
import { ConnectionPage } from "./page/view.js";
import { useDrawer } from "./drawer/place.js";
import { askTools } from "./tools.js";

interface Props {
  /** Whether the screen is shown; opening it, or another connection's page, reads what it shows again. */
  readonly active: boolean;
  readonly at: Route;
  readonly settings?: unknown;
}

/**
 * The connections: the list, which stays mounted under a connection's page, the page the route names, and the drawer
 * that adds or edits one. The drawer is let go when the screen is left or another connection's page opened, so coming
 * back opens none.
 */
function ConnectionsView({ active, at }: Props) {
  const { value: now, error } = settings.useSnapshot();
  const { shown, open, close } = useDrawer(active, at.connection);
  const connection = now && at.connection !== undefined ? connectionAt(at.connection, now) : undefined;
  const installed = now && JSON.stringify([now.heads.liveId, now.installation]);
  useEffect(() => {
    if (active && installed !== undefined) {
      void askTools();
    }
  }, [active, at.connection, installed]);
  return (
    <>
      <div hidden={at.connection !== undefined}>
        <ConnectionList
          onAdd={() => {
            open(undefined);
          }}
        />
      </div>
      {at.connection !== undefined &&
        !connection &&
        missingPage(at.connection, now !== undefined && error === undefined, error)}
      {now && connection && (
        <ConnectionPage
          key={connection.connectionId}
          {...{ connection, now }}
          onEdit={toSecret => {
            open(connection, toSecret);
          }}
        />
      )}
      {shown && <ConnectionDrawer opened={shown.opened} toSecret={shown.toSecret} onClose={close} />}
    </>
  );
}

/** The page of a connection the settings do not hold, or that they are being read or could not be. */
const missingPage = (name: string, isRead: boolean, error: string | undefined) => (
  <Page label={"Connection " + name}>
    <PageHeader title={isRead ? "Connection not found" : "Connection " + name} />
    <p>
      {isRead
        ? "The settings have no connection named " + name + ". "
        : error === undefined
          ? "Reading the connections… "
          : "The settings could not be read: " + error + ". "}
      <TextLink href={connectionHash()}>Back to the connections</TextLink>
    </p>
  </Page>
);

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
