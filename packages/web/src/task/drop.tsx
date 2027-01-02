import { isDrafted, taskChange } from "../draft/drop/change.js";
import { DropButton } from "../draft/drop/dialog.js";
import { draft, live } from "../saved/members.js";

import { afterDrop } from "./after-drop.js";

/** The button that drops the changes of a task, on its page while the draft has any. */
export function DropTask({ taskId }: { readonly taskId: string }) {
  const drafted = draft.useSnapshot().value;
  const published = live.useSnapshot().value;
  const change = drafted && published && taskChange(taskId, drafted, published);
  return (
    change &&
    isDrafted(change) && (
      <DropButton
        asked={{ taskId }}
        onDone={({ changes: [{ before }] }) => {
          afterDrop(before !== null);
        }}
      >
        Drop changes
      </DropButton>
    )
  );
}
