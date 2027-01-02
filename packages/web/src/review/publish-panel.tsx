import { useRef, useState } from "react";

import { ConsoleButton } from "../controls/button.js";
import { Icon } from "../controls/icon.js";
import { Help, Panel, PanelTitle } from "../controls/panel.js";
import { ReadFailure } from "../controls/read-failure.js";
import { useSay } from "../controls/toast.js";
import { settings } from "../saved/settings.js";
import { workspace } from "../saved/workspace.js";

import type { ChangedRow } from "./changed-tasks.js";
import { publish } from "./flight/publish.js";
import { fromTitle } from "./flight/use-focus.js";
import type { Names } from "./names.js";
import { reviewDraft } from "./opened/follow.js";
import type { ReviewOpen } from "./opened/store.js";
import { PublishConfirm } from "./publish-confirm.js";
import { reachText } from "./reach.js";
import { RefusalBox } from "./refusal-box.js";
import { blockedText } from "./standing.js";

interface Props {
  readonly open: ReviewOpen;
  readonly rows: readonly ChangedRow[];
  readonly names: Names;
  /** Which keeps nobody from publishing. */
  readonly hasFailedCase: boolean;
}

/** The message that a publication starts with: the task that it updates, or how many. */
const messagePrefill = ([first, ...others]: readonly ChangedRow[]) =>
  "Update " + (first && others.length === 0 ? first.name : String(others.length + 1) + " tasks");

/**
 * The Publish panel, in a draft's dashed violet: which workflows a publish reaches, that cases fail, that the draft was
 * saved again since, how to publish, and why the last publish was refused or none can go by this review any more.
 */
export function PublishPanel({ open, rows, names, hasFailedCase }: Props) {
  const { examined, refusal } = open;
  const say = useSay();
  const workflows = examined?.view.workflows.changed.map(names.workflow);
  return (
    <Panel
      role="region"
      aria-label="Publish"
      className="border-[1.5px] border-dashed border-draft [overflow-wrap:anywhere]"
    >
      <PanelTitle>Publish</PanelTitle>
      <SettingsUnread />
      {workflows && <span className="text-ink-2">{reachText(workflows)}</span>}
      {hasFailedCase && casesFail}
      <NewerChanges open={open} />
      <PublishSteps
        blocked={blockedText(open)}
        prefill={messagePrefill(rows)}
        onPublish={message => void publish({ message, tasks: rows.length, workflows: workflows ?? [], say })}
      />
      {refusal && <RefusalBox refusal={refusal}>{refusal.needsReview && reviewAgain}</RefusalBox>}
    </Panel>
  );
}

const casesFail = (
  <span className="flex items-center gap-1.5 font-medium text-bad">
    <Icon name="failed" />
    Some cases fail on this draft.
  </span>
);

/** Why workflows and connections are told by their IDs, if the settings that name them could not be read. */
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
  <ConsoleButton className="self-start" onClick={fromTitle(reviewDraft)}>
    Review again
  </ConsoleButton>
);

interface StepsProps {
  /** Why this cannot be published as it stands, or none. */
  readonly blocked: string | undefined;
  readonly prefill: string;
  readonly onPublish: (message: string) => void;
}

/** Publish, off with why while it cannot be, and the question it asks first. Cancel puts the focus back on it. */
function PublishSteps({ blocked, prefill, onPublish }: StepsProps) {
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
        Publish
      </ConsoleButton>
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
