import { useState } from "react";

import { addAnswer, type Answer } from "../editor/answers.js";
import { useStored } from "../reads/hooks.js";
import { IconSprite } from "../controls/icon.js";
import { emptyPlan, type TestPlan } from "../editor/test-panel.js";
import { FlightDialog } from "../review/flight/dialog.js";
import { ToastProvider } from "../controls/toast.js";
import { useDraftsOff } from "../draft/store.js";
import { shownRoute } from "../routes/hashes.js";
import { useRoute } from "../routes/use-address.js";
import { settingsKey, useSettings } from "../settings/use-document.js";
import { isKeptPlan } from "../reads/stored.js";
import { usePublished } from "../version/published.js";

import { keptScreens, shownScreens } from "./screens.js";
import { ConsoleSidebar } from "./sidebar.js";
import { ConsoleMain } from "./screen-frame.js";
import { ConsoleHeader } from "./header.js";

/**
 * The console: the sections beside a header and the screen in view. The views that hold state stay mounted so that
 * switching keeps what each holds, with the test plan the runs and the files share. Each has its own error boundary,
 * so a screen that throws while it renders shows its error only where it is shown, and the others keep theirs.
 */
export function App() {
  const route = shownRoute(useRoute(), useDraftsOff());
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
  const settings = useSettings(settingsKey(route), usePublished().round);
  const problems = settings.state.answer?.problems;
  const answerInPlan = (target: string, answer: Answer) => {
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
        <ConsoleSidebar view={route.view} problems={problems?.length ?? 0} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col pr-3 pb-3">
          <ConsoleHeader notice={notice} problems={problems} />
          <ConsoleMain>
            {keptScreens({ route, settings, plan, setPlan, onAnswer: answerInPlan })}
            {shownScreens(route, settings)}
          </ConsoleMain>
        </div>
      </div>
      <FlightDialog />
    </ToastProvider>
  );
}
