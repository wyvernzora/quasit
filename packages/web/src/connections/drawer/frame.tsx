import type { ReactNode } from "react";

import { ConsoleButton } from "../../controls/button.js";
import { Icon } from "../../controls/icon.js";

/** The drawer's title and its close button. */
export function drawerHeading(editing: string | undefined, close: () => void) {
  return (
    <div className="flex items-center gap-2 border-b border-hairline px-4 py-3.5">
      <h2 id="connection-drawer" className="text-[16px] font-bold">
        {editing === undefined ? "Add connection" : "Edit " + editing}
      </h2>
      <span className="flex-1" />
      <ConsoleButton small aria-label="Close panel" onClick={close}>
        <Icon name="x" />
      </ConsoleButton>
    </div>
  );
}

/** Add or Save, Cancel, and by them `told`, what came of the last attempt. */
export function drawerButtons(editing: string | undefined, busy: boolean, close: () => void, told: ReactNode) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-hairline px-4 py-3">
      <ConsoleButton look="now" type="submit" form="connection-form" disabled={busy}>
        <Icon name="now" />
        {editing === undefined ? "Add" : "Save"}, applies now
      </ConsoleButton>
      <ConsoleButton onClick={close}>Cancel</ConsoleButton>
      {told}
    </div>
  );
}
