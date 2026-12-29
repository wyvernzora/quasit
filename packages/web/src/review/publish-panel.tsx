import { type ReactNode, useRef, useState } from "react";

import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { Help, Panel, PanelTitle } from "../controls/panel.js";
import { ReadFailure, Reading } from "../controls/read-failure.js";
import { useSay } from "../controls/toast.js";
import { changedTasks } from "../draft/overlay.js";
import { RevertAll } from "../draft/revert-all.js";
import type { DraftState } from "../draft/store.js";
import { blockedText } from "../draft/words.js";
import type { SettingsStore } from "../settings/use-document.js";
import type { TaskEntry } from "../tasks/entries.js";

import { publish } from "./flight/publish.js";
import type { Refusal } from "./flight/store.js";
import { messagePrefill, type Owned } from "./owners.js";
import { PublishConfirm } from "./publish-confirm.js";
import { reachedWorkflows, reachText } from "./reach.js";
import { RefusalBox } from "./refusal-box.js";

interface Props {
  readonly settings: SettingsStore;
  readonly tasks: readonly TaskEntry[];
  readonly draft: DraftState;
  readonly owned: readonly Owned[];
  readonly ownerOf: (path: string) => Owned;
  readonly refusal: Refusal | undefined;
  /** Puts the focus on the screen's title, as when the panel goes with the last change. */
  readonly focusTitle: () => void;
}

/**
 * The Publish panel, in a draft's dashed violet: which workflows a publish reaches, how to publish or revert the
 * changes, and why the last publish was refused.
 */
export function PublishPanel({ settings, tasks, draft, owned, ownerOf, refusal, focusTitle }: Props) {
  const say = useSay();
  const workflows = reachedWorkflows(settings.state.answer?.settings.workflows ?? [], tasks, owned);
  const labelOf = (path: string) => ownerOf(path).label;
  return (
    <Panel role="region" aria-label="Publish" className="border-[1.5px] border-dashed border-draft">
      <PanelTitle>Publish</PanelTitle>
      {reachLine(settings, workflows)}
      <PublishSteps
        blocked={blockedText(draft)}
        prefill={messagePrefill(owned)}
        onPublish={message => {
          void publish({ message, files: owned.length, workflows, labelOf, say });
        }}
      >
        <RevertAll
          count={draft.files.size}
          tasks={changedTasks(draft.files, tasks).rows.length}
          close={focusTitle}
          inPanel
        />
      </PublishSteps>
      {refusal && <RefusalBox refusal={refusal} />}
    </Panel>
  );
}

interface StepsProps {
  /** Why the draft cannot be published as it stands, or none. */
  readonly blocked: string | undefined;
  readonly prefill: string;
  readonly onPublish: (message: string) => void;
  /** The button beside Publish. */
  readonly children: ReactNode;
}

/** Publish, off with why while the draft cannot be, and the question it asks first. Cancel puts the focus back on it. */
function PublishSteps({ blocked, prefill, onPublish, children }: StepsProps) {
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <ConsoleButton
          ref={button}
          look="publish"
          disabled={blocked !== undefined}
          onClick={() => {
            setAsking(true);
          }}
        >
          <Icon name="draft" />
          Publish
        </ConsoleButton>
        {children}
      </div>
      {blocked !== undefined && <Help>{blocked}</Help>}
      {asking && (
        <PublishConfirm
          prefill={prefill}
          blocked={blocked !== undefined}
          onPublish={message => {
            setAsking(false);
            onPublish(message);
          }}
          onCancel={() => {
            setAsking(false);
            button.current?.focus();
          }}
        />
      )}
    </>
  );
}

/** Which workflows a publish reaches, once the settings are read, or that they are not. */
function reachLine({ state: { answer, error }, reload }: SettingsStore, workflows: readonly string[]) {
  const again = () => void reload();
  return (
    <>
      {error !== undefined && <ReadFailure what="The settings" error={error} onRetry={again} />}
      {answer !== undefined && <span className="text-ink-2">{reachText(workflows)}</span>}
      {answer === undefined && error === undefined && <Reading what="The settings" error={undefined} onRetry={again} />}
    </>
  );
}
