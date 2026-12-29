import { useMemo, useState } from "react";

import { Help } from "../controls/panel.js";
import { Reading } from "../controls/read-failure.js";
import type { DraftState } from "../draft/store.js";
import { useRead } from "../reads/use-read.js";
import { shortCommit } from "../runs/words.js";
import type { SettingsStore } from "../settings/use-document.js";
import { commitFiles } from "../task/history/commit-files.js";
import type { FileChange } from "../task/history/file-changes.js";
import { FileDiffPanel } from "../task/history/file-diff-panel.js";
import type { TaskEntry } from "../tasks/entries.js";

import { reviewChanges, showingText } from "./changes.js";
import { ChangedFiles } from "./changed-files.js";
import { CheckPanel } from "./check-panel.js";
import type { Refusal } from "./flight/store.js";
import { type Owned, ownership } from "./owners.js";
import { PublishPanel } from "./publish-panel.js";

interface Props {
  /** The deployed commit, which the differences are against. */
  readonly commit: string;
  readonly settings: SettingsStore;
  readonly tasks: readonly TaskEntry[];
  readonly draft: DraftState;
  /** The draft's changed paths, sorted, with their owners. */
  readonly owned: readonly Owned[];
  /** Why the last publish was refused, while the draft is as it was then. */
  readonly refusal: Refusal | undefined;
  readonly focusTitle: () => void;
}

/**
 * The review of a draft with changes: the Publish panel, the changed files and the check beside the differences, one
 * panel per file as the History tab draws them, all of them or the one chosen.
 */
export function ReviewBody(props: Props) {
  const { commit, tasks, draft, owned, refusal } = props;
  const deployed = useRead(() => commitFiles(commit), commit);
  const [chosen, setChosen] = useState<string>();
  const changes = useMemo(
    () => deployed.data && reviewChanges(owned, draft.files, deployed.data),
    [owned, draft.files, deployed.data],
  );
  const ownerOf = ownership(draft.files, tasks);
  const shown = changes?.find(change => change.name === chosen);
  return (
    <div className="grid grid-cols-[300px_minmax(0,1fr)] items-start gap-3.5">
      <div role="complementary" aria-label="Draft" className="flex min-w-0 flex-col gap-3.5">
        <PublishPanel {...props} ownerOf={ownerOf} />
        {changes && (
          <ChangedFiles
            changes={changes}
            chosen={shown?.name}
            onChoose={name => {
              setChosen(name === shown?.name ? undefined : name);
            }}
          />
        )}
        <CheckPanel commit={commit} draft={draft} owned={owned} ownerOf={ownerOf} refused={refusal?.check} />
      </div>
      <section aria-label="Changes" className="flex min-w-0 flex-col gap-3">
        {changes ? (
          differences(changes, shown)
        ) : (
          <Reading what={"The files of " + shortCommit(commit)} error={deployed.error} onRetry={deployed.reload} />
        )}
      </section>
    </div>
  );
}

/** The differences under the line that says which are shown: one panel per file, or the chosen file's. */
const differences = (changes: readonly FileChange[], shown: FileChange | undefined) => (
  <>
    <Help>{showingText(changes.length, shown?.label)}</Help>
    {(shown ? [shown] : changes).map(change => (
      <FileDiffPanel key={change.name} change={change} />
    ))}
  </>
);
