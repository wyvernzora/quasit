import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { useDraftState } from "../draft/store.js";

/** The header's Review, in publish's violet, while the draft changes any file: it opens the draft's review. */
export function ReviewButton() {
  const { files } = useDraftState();
  if (files.size === 0) {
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
