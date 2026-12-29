import { Panel, PanelTitle } from "../controls/panel.js";
import { ReadFailure, Reading } from "../controls/read-failure.js";
import { changedTasks } from "../draft/overlay.js";
import { RevertAll } from "../draft/revert-all.js";
import type { DraftState } from "../draft/store.js";
import type { SettingsStore } from "../settings/use-document.js";
import type { TaskEntry } from "../tasks/entries.js";

import type { Owned } from "./owners.js";
import { reachedWorkflows, reachText } from "./reach.js";

interface Props {
  readonly settings: SettingsStore;
  readonly tasks: readonly TaskEntry[];
  readonly draft: DraftState;
  readonly owned: readonly Owned[];
  /** Puts the focus on the screen's title, as when the panel goes with the last change. */
  readonly focusTitle: () => void;
}

/** The Publish panel, in a draft's dashed violet: which workflows a publish reaches, and Revert all changes…. */
export function PublishPanel({ settings, tasks, draft, owned, focusTitle }: Props) {
  const { answer, error } = settings.state;
  return (
    <Panel role="region" aria-label="Publish" className="border-[1.5px] border-dashed border-draft">
      <PanelTitle>Publish</PanelTitle>
      {error !== undefined && <ReadFailure what="The settings" error={error} onRetry={() => void settings.reload()} />}
      {answer !== undefined && (
        <span className="text-ink-2">{reachText(reachedWorkflows(answer.settings.workflows, tasks, owned))}</span>
      )}
      {answer === undefined && error === undefined && (
        <Reading what="The settings" error={undefined} onRetry={() => void settings.reload()} />
      )}
      <div className="flex flex-wrap gap-2">
        <RevertAll
          count={draft.files.size}
          tasks={changedTasks(draft.files, tasks).rows.length}
          close={focusTitle}
          inPanel
        />
      </div>
    </Panel>
  );
}
