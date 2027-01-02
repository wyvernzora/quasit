import { IconSprite } from "../controls/icon.js";
import { FlightDialog } from "../review/flight/dialog.js";
import { ToastProvider } from "../controls/toast.js";
import { useRoute } from "../routes/use-address.js";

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
  const route = useRoute();
  return (
    <ToastProvider>
      <div className="flex h-svh overflow-hidden bg-sidebar">
        <IconSprite />
        <ConsoleSidebar view={route.view} />
        <div className="flex min-h-0 min-w-0 flex-1 flex-col pr-3 pb-3">
          <ConsoleHeader />
          <ConsoleMain>
            {keptScreens(route)}
            {shownScreens(route)}
          </ConsoleMain>
        </div>
      </div>
      <FlightDialog />
    </ToastProvider>
  );
}
