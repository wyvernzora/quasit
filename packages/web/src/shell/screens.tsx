import type { Answer } from "../editor/answers.js";
import { ConnectionsScreen } from "../connections/view.js";
import { EditorView } from "../editor/view.js";
import { NotificationsView } from "../notifications/view.js";
import { DraftReview } from "../review/view.js";
import { type Route, unbuilt } from "../routes/hashes.js";
import { RunsView } from "../runs/view.js";
import { TasksView } from "../tasks/view.js";
import type { TestPlan } from "../editor/test-panel.js";
import type { SettingsStore } from "../settings/use-document.js";
import { WorkflowScreens } from "../workflows/screens.js";

import { ViewBoundary } from "./view-boundary.js";
import { UnbuiltView } from "./unbuilt-view.js";

/** What the screens are drawn with: the route, the settings, and the test plan the runs and the files share. */
interface Screens {
  readonly route: Route;
  readonly settings: SettingsStore;
  readonly plan: TestPlan;
  readonly setPlan: (plan: TestPlan) => void;
  readonly onAnswer: (target: string, answer: Answer) => void;
}

/** The screens that hold state, kept mounted and hidden while another is in view. */
export function keptScreens({ route, settings, plan, setPlan, onAnswer }: Screens) {
  return (
    <>
      <div hidden={route.view !== "runs"}>
        <ViewBoundary at={location.hash}>
          <RunsView
            active={route.view === "runs"}
            at={route}
            workflows={settings.state.answer?.settings.workflows ?? []}
          />
        </ViewBoundary>
      </div>
      <div className="h-full" hidden={route.view !== "tasks"}>
        <ViewBoundary at={location.hash}>
          <TasksView active={route.view === "tasks"} at={route} settings={settings} />
        </ViewBoundary>
      </div>
      <div className="view" hidden={route.view !== "files"}>
        <ViewBoundary at={location.hash}>
          <EditorView plan={plan} setPlan={setPlan} onAnswer={onAnswer} />
        </ViewBoundary>
      </div>
      <div hidden={route.view !== "workflows"}>
        <ViewBoundary at={location.hash}>
          <WorkflowScreens active={route.view === "workflows"} at={route} settings={settings} />
        </ViewBoundary>
      </div>
    </>
  );
}

/** The screens drawn only while in view, and the connections, which keep their own. */
export function shownScreens(route: Route, settings: SettingsStore) {
  return (
    <>
      {route.view === "notifications" && (
        <ViewBoundary at={location.hash}>
          <NotificationsView show={route.show ?? "all"} settings={settings.state} />
        </ViewBoundary>
      )}
      {route.view === "draft" && (
        <ViewBoundary at={location.hash}>
          <DraftReview settings={settings} />
        </ViewBoundary>
      )}
      <ConnectionsScreen active={route.view === "connections"} at={route} settings={settings} />
      {unbuilt.map(
        screen =>
          route.view === screen && (
            <ViewBoundary key={screen} at={location.hash}>
              <UnbuiltView screen={screen} />
            </ViewBoundary>
          ),
      )}
    </>
  );
}
