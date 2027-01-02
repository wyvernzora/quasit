import { useRef, useState } from "react";

import { cn } from "../components/ui/utils.js";
import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { Help, Panel, PanelTitle } from "../controls/panel.js";
import { ReadFailure } from "../controls/read-failure.js";
import { useSay } from "../controls/toast.js";
import { settings } from "../saved/settings.js";
import { workspace } from "../saved/workspace.js";

import { type ActionWords, goBackWords, publishWords } from "./action-words.js";
import type { ChangedRow } from "./changed-tasks.js";
import { publish } from "./flight/publish.js";
import { fromTitle } from "./flight/use-focus.js";
import type { Names } from "./names.js";
import { reviewAnew } from "./opened/follow.js";
import type { ReviewOpen } from "./opened/store.js";
import { PublishConfirm } from "./publish-confirm.js";
import { RefusalBox } from "./refusal-box.js";
import { blockedText } from "./standing.js";

interface Props {
  readonly open: ReviewOpen;
  readonly rows: readonly ChangedRow[];
  readonly names: Names;
  /** What the version is called that this goes back to, if it is not the draft. */
  readonly earlier: string | undefined;
}

/**
 * The Publish panel, in a draft's dashed violet, or the one to go back: which automations it reaches, that the draft was
 * saved again since, how to do it, and why it was refused the last time or cannot go by this review any more.
 */
export function PublishPanel({ open, rows, names, earlier }: Props) {
  const { examined, refusal } = open;
  const say = useSay();
  const automations = examined?.view.automations.changed.map(names.automation);
  const words = earlier === undefined ? publishWords(rows) : goBackWords(earlier);
  return (
    <Panel
      role="region"
      aria-label={words.action}
      className={cn("[overflow-wrap:anywhere]", earlier === undefined && "border-[1.5px] border-dashed border-draft")}
    >
      <PanelTitle>{words.action}</PanelTitle>
      <SettingsUnread />
      {automations && <span className="text-ink-2">{words.reach(automations)}</span>}
      {earlier === undefined && <NewerChanges open={open} />}
      <PublishSteps
        blocked={blockedText(open)}
        words={words}
        onPublish={message =>
          void publish({ earlier, message, tasks: rows.length, automations: automations ?? [], say })
        }
      />
      {refusal && <RefusalBox refusal={refusal}>{refusal.needsReview && reviewAgain}</RefusalBox>}
    </Panel>
  );
}

/** Why automations and connections are told by their IDs, if the settings that name them could not be read. */
function SettingsUnread() {
  const { value, error } = settings.useSnapshot();
  return value || error === undefined ? null : (
    <ReadFailure what="The settings" error={error} onRetry={() => void settings.refresh()} />
  );
}

/** That something was saved after the review was opened, with a new review unless the refusal below offers it. */
function NewerChanges({ open: { review, refusal } }: Pick<Props, "open">) {
  const draftId = workspace.useSnapshot().value?.heads.draftId;
  if (draftId === undefined || draftId === review.snapshotId) {
    return null;
  }
  return (
    <>
      <span role="status">The draft has newer changes, which this review does not have.</span>
      {!refusal?.needsReview && reviewAgain}
    </>
  );
}

const reviewAgain = (
  <ConsoleButton className="self-start" onClick={fromTitle(reviewAnew)}>
    Review again
  </ConsoleButton>
);

interface StepsProps {
  /** Why this cannot become live as it stands, or none. */
  readonly blocked: string | undefined;
  readonly words: ActionWords;
  readonly onPublish: (message: string) => void;
}

/** The button, off with why while it cannot be, and the question it asks first. Cancel puts the focus back on it. */
function PublishSteps({ blocked, words, onPublish }: StepsProps) {
  const [asking, setAsking] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <ConsoleButton
        ref={button}
        look="publish"
        className="self-start"
        disabled={blocked !== undefined}
        onClick={() => {
          setAsking(true);
        }}
      >
        <Icon name="draft" />
        {words.action}
      </ConsoleButton>
      {blocked !== undefined && <Help>{blocked}</Help>}
      {asking && (
        <PublishConfirm
          words={words}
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
