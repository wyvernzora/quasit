import { useState } from "react";

import { addAnswer, type Answer } from "./answers.js";
import { ConnectionsScreen } from "./connections-view.js";
import { ConsoleHeader } from "./console-header.js";
import { ConsoleSidebar } from "./console-sidebar.js";
import { EditorView } from "./editor-view.js";
import { useStored } from "./hooks.js";
import { IconSprite } from "./icon.js";
import { NotificationsView } from "./notifications-view.js";
import { unbuilt } from "./route.js";
import { RunsView } from "./runs-view.js";
import { TasksView } from "./tasks-view.js";
import { emptyPlan, type TestPlan } from "./test-panel.js";
import { ToastProvider } from "./toast.js";
import { UnbuiltView } from "./unbuilt-view.js";
import { useRoute } from "./use-route.js";
import { settingsKey, useSettings } from "./use-settings.js";
import { ViewBoundary } from "./view-boundary.js";
import { WorkflowScreens } from "./workflow-screens.js";
import { isKeptPlan } from "./stored.js";

/**
 * The console: the sections beside a header and the screen in view. The views that hold state stay mounted so that
 * switching keeps what each holds, with the test plan the runs and the files share. Each has its own error boundary,
 * so a screen that throws while it renders shows its error only where it is shown, and the others keep theirs.
 */
export function App() {
  const at = useRoute();
  // The live targets are not kept across a reload: kept, they could make a later test run against another workspace,
  // served on the same port, call its services for real.
  const [stored, setStored] = useStored<Omit<TestPlan, "live">>("quasit.test", emptyPlan, isKeptPlan);
  const [live, setLive] = useState(emptyPlan.live);
  const plan: TestPlan = { ...stored, live };
  const setPlan = ({ input, answers, live: typed }: TestPlan) => {
    setStored({ input, answers });
    setLive(typed);
  };
  const [notice, setNotice] = useState("");
  const settings = useSettings(settingsKey(at));
  const problems = settings.state.answer?.problems;
  const useAnswer = (target: string, answer: Answer) => {
    try {
      setPlan({ ...plan, answers: addAnswer(plan.answers, target, answer) });
      setNotice("Added an answer for " + target + " to the test plan");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <ToastProvider>
      <div className="flex h-svh overflow-hidden bg-sidebar">
        <IconSprite />
        <ConsoleSidebar view={at.view} problems={problems?.length ?? 0} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col pr-3 pb-3">
          <ConsoleHeader notice={notice} problems={problems} />
          <main className="min-h-0 flex-1 overflow-auto rounded-[14px] bg-page dark:border">
            <div hidden={at.view !== "runs"}>
              <ViewBoundary at={location.hash}>
                <RunsView
                  active={at.view === "runs"}
                  at={at}
                  workflows={settings.state.answer?.settings.workflows ?? []}
                />
              </ViewBoundary>
            </div>
            <div className="h-full" hidden={at.view !== "tasks"}>
              <ViewBoundary at={location.hash}>
                <TasksView active={at.view === "tasks"} at={at} settings={settings} />
              </ViewBoundary>
            </div>
            <div className="view" hidden={at.view !== "files"}>
              <ViewBoundary at={location.hash}>
                <EditorView plan={plan} setPlan={setPlan} onAnswer={useAnswer} />
              </ViewBoundary>
            </div>
            <div hidden={at.view !== "workflows"}>
              <ViewBoundary at={location.hash}>
                <WorkflowScreens active={at.view === "workflows"} at={at} settings={settings} />
              </ViewBoundary>
            </div>
            {at.view === "notifications" && (
              <ViewBoundary at={location.hash}>
                <NotificationsView show={at.show ?? "all"} settings={settings.state} />
              </ViewBoundary>
            )}
            <ConnectionsScreen active={at.view === "connections"} at={at} settings={settings} />
            {unbuilt.map(
              screen =>
                at.view === screen && (
                  <ViewBoundary key={screen} at={location.hash}>
                    <UnbuiltView screen={screen} />
                  </ViewBoundary>
                ),
            )}
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
