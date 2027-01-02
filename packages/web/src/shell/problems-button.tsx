import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { useProblems } from "../notifications/use-attention.js";
import { notificationsHash } from "../routes/queries.js";

import { problemsLabel } from "./problems.js";

/**
 * The count of what does not work, which opens the problems on the Notifications screen. With no problem, or before
 * the server told of any, it shows nothing.
 */
export function ProblemsButton() {
  const label = problemsLabel(useProblems().length);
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
