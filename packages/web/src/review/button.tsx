import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { useChangedTasks } from "../version/changed-tasks.js";

/**
 * The header's Review, in publish's violet, while the draft changes any task or could not be read: it opens the draft's
 * review, for which the server reads it itself.
 */
export function ReviewButton() {
  const { value, error } = useChangedTasks();
  if (!value && error === undefined) {
    return null;
  }
  return (
    <ConsoleButton look="publish" asChild className="flex-none">
      <a href="#draft">
        <Icon name="draft" />
        Review
      </a>
    </ConsoleButton>
  );
}
