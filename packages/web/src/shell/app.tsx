import { IconSprite } from "../controls/icon.js";
import { FlightDialog } from "../review/flight/dialog.js";
import { ToastProvider } from "../controls/toast.js";
import { useDraftsOff } from "../draft/store.js";
import { shownRoute } from "../routes/hashes.js";
import { useRoute } from "../routes/use-address.js";
import { settingsKey, useSettings } from "../settings/use-document.js";
import { usePublished } from "../version/published.js";

import { keptScreens, shownScreens } from "./screens.js";
import { ConsoleSidebar } from "./sidebar.js";
import { ConsoleMain } from "./screen-frame.js";
import { ConsoleHeader } from "./header.js";

/**
 * The console: the sections beside a header and the screen in view. The views that hold state stay mounted so that
 * switching keeps what each holds. Each has its own error boundary, so a screen that throws while it renders shows its
 * error only where it is shown, and the others keep theirs.
 */
export function App() {
  const route = shownRoute(useRoute(), useDraftsOff());
  const settings = useSettings(settingsKey(route), usePublished().round);
  const problems = settings.state.answer?.problems;
  return (
    <ToastProvider>
      <div className="flex h-svh overflow-hidden bg-sidebar">
        <IconSprite />
        <ConsoleSidebar view={route.view} problems={problems?.length ?? 0} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col pr-3 pb-3">
          <ConsoleHeader problems={problems} />
          <ConsoleMain>
            {keptScreens({ route, settings })}
            {shownScreens(route, settings)}
          </ConsoleMain>
        </div>
      </div>
      <FlightDialog />
    </ToastProvider>
  );
}
