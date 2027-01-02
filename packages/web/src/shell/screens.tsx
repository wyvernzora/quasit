import { ConnectionsScreen } from "../connections/view.js";
import { Page, PageHeader } from "../controls/page-header.js";
import { NotificationsView } from "../notifications/view.js";
import { GoBackReview } from "../review/back/view.js";
import { DraftReview } from "../review/view.js";
import type { Route } from "../routes/hashes.js";
import { RunsView } from "../runs/view.js";
import { SettingsView } from "../settings/view.js";
import { TasksView } from "../tasks/view.js";
import { AutomationScreens } from "../automations/screens.js";

import { ViewBoundary } from "./view-boundary.js";

/** The screens that hold state, kept mounted and hidden while another is in view. */
export function keptScreens(route: Route) {
  return (
    <>
      <div hidden={route.view !== "runs"}>
        <ViewBoundary at={location.hash}>
          <RunsView active={route.view === "runs"} at={route} />
        </ViewBoundary>
      </div>
      <div className="h-full" hidden={route.view !== "tasks"}>
        <ViewBoundary at={location.hash}>
          <TasksView active={route.view === "tasks"} at={route} />
        </ViewBoundary>
      </div>
      <div hidden={route.view !== "automations"}>
        <ViewBoundary at={location.hash}>
          <AutomationScreens active={route.view === "automations"} at={route} />
        </ViewBoundary>
      </div>
    </>
  );
}

/** The screens drawn only while in view, and the connections, which keep their own. */
export function shownScreens(route: Route) {
  return (
    <>
      {route.view === "notifications" && (
        <ViewBoundary at={location.hash}>
          <NotificationsView show={route.show ?? "all"} />
        </ViewBoundary>
      )}
      {route.view === "draft" && (
        <ViewBoundary at={location.hash}>
          <DraftReview />
        </ViewBoundary>
      )}
      {route.view === "go-back" && route.activationId !== undefined && (
        <ViewBoundary at={location.hash}>
          <GoBackReview key={route.activationId} activationId={route.activationId} taskId={route.task} />
        </ViewBoundary>
      )}
      <ConnectionsScreen active={route.view === "connections"} at={route} />
      {route.view === "settings" && (
        <ViewBoundary at={location.hash}>
          <SettingsView />
        </ViewBoundary>
      )}
      {route.view === "dashboard" && (
        <ViewBoundary at={location.hash}>
          <Page label="Dashboard">
            <PageHeader title="Dashboard" />
            <p>This screen is not built yet.</p>
          </Page>
        </ViewBoundary>
      )}
    </>
  );
}
