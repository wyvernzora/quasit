import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { notificationsHash } from "../routes/queries.js";
import type { Problem } from "../settings/document.js";

import { problemsLabel } from "./problems.js";

/**
 * The count of what the server reports it cannot run, which opens the problems on the Notifications screen. With no
 * problem, or before the settings were read, it shows nothing.
 */
export function ProblemsButton({ problems = [] }: { readonly problems?: readonly Problem[] | undefined }) {
  const label = problemsLabel(problems.length);
  if (label === undefined) {
    return null;
  }
  return (
    <ConsoleButton
      look="warning"
      className="m-0 h-10 flex-none rounded-[10px]"
      onClick={() => {
        location.hash = notificationsHash("problems");
      }}
    >
      <Icon name="broken" />
      {label}
    </ConsoleButton>
  );
}
