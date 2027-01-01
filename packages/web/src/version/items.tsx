import { Icon } from "../controls/icon.js";
import { ReadFailure } from "../controls/read-failure.js";
import { counted } from "../draft/words.js";
import { draft, live } from "../saved/members.js";
import { refreshWorkspace } from "../saved/workspace.js";

import { row } from "./changes.js";
import { liveVersion } from "./live-version.js";
import { type Shown, versionSub } from "./words.js";

/**
 * What the button opens: the version that is live, with when it became so, and why it or the draft could not be read,
 * with the count that the button then has no place for, or that the draft has no changes.
 */
export function VersionItems({ version, changed, unread }: Shown) {
  const isRead = changed.error === undefined && unread === undefined;
  return (
    <>
      <div className={row}>
        <Icon name="cap3" className="mt-0.5" />
        <span>
          <span className="block font-bold">Published</span>
          <span className="block text-[12.5px] text-muted-foreground">{versionSub(version, Date.now())}</span>
        </span>
      </div>
      {!isRead && changed.value ? (
        <p className={note}>{counted(changed.value, "changed task") + " in the draft, as it was read last."}</p>
      ) : null}
      {changed.error !== undefined && failure("The draft", changed.error, rereadSets)}
      {unread !== undefined && failure("What is live", unread, rereadVersion)}
      {changed.value === 0 && isRead && <p className={note}>No changes. Editing a task’s code starts a draft.</p>}
    </>
  );
}

const note = "px-2.5 pt-1 pb-2 text-[12.5px] text-muted-foreground";

const failure = (what: string, error: string, onRetry: () => void) => (
  <div className="px-2.5 py-2 text-[12.5px]">
    <ReadFailure what={what} error={error} onRetry={onRetry} />
  </div>
);

function rereadVersion() {
  void refreshWorkspace();
  void liveVersion.refresh();
}

function rereadSets() {
  void draft.refresh();
  void live.refresh();
}
