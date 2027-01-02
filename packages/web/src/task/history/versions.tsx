import { useState } from "react";

import type { SavedTask } from "@quasit/api/internal";

import { ConsoleButton } from "../../controls/button.js";
import { Help } from "../../controls/panel.js";
import { Reading } from "../../controls/read-failure.js";
import { changedFields } from "../../draft/drop/change.js";
import { DropButton } from "../../draft/drop/dialog.js";
import { takenNote } from "../../draft/drop/words.js";
import { usePoll } from "../../reads/hooks.js";
import { TaskChanges } from "../../review/changes/task-changes.js";
import { readBothVersions } from "../../saved/history.js";
import { draft } from "../../saved/members.js";
import { namesInEither } from "../../tasks/linked.js";

import type { HistoryRow } from "./rows.js";

interface Props {
  readonly taskId: string;
  readonly row: HistoryRow;
  /** When the change became live, in words. */
  readonly when: string;
  /** Called once the draft has the version. */
  readonly onTaken: () => void;
}

/** What a change made of the task, beside the version before it or beside the draft. */
export function Versions({ taskId, row: { change, earlier }, when, onTaken }: Props) {
  const [isOfDraft, setIsOfDraft] = useState(false);
  const load = () => readBothVersions(taskId, change, earlier);
  const { data, error, reload } = usePoll(load, 0, true, change.activationId);
  if (!data) {
    return <Reading what="The version" error={error} onRetry={reload} />;
  }
  const { before, after } = data;
  return (
    <div className="mt-2.5 flex min-w-0 flex-col gap-3">
      {after && <CompareWith isOfDraft={isOfDraft} onChoose={setIsOfDraft} />}
      {after && isOfDraft ? (
        <BesideDraft version={after} when={when} onTaken={onTaken} />
      ) : (
        <Compared before={before} after={after} />
      )}
    </div>
  );
}

interface ChoiceProps {
  readonly isOfDraft: boolean;
  readonly onChoose: (isOfDraft: boolean) => void;
}

const choices = [
  { label: "Version before", isOfDraft: false },
  { label: "Draft", isOfDraft: true },
];

const CompareWith = ({ isOfDraft, onChoose }: ChoiceProps) => (
  <div role="group" aria-label="Compare with" className="flex flex-wrap items-center gap-1.5">
    <Help>Compare with</Help>
    {choices.map(choice => (
      <ConsoleButton
        key={choice.label}
        small
        aria-pressed={choice.isOfDraft === isOfDraft}
        className={choice.isOfDraft === isOfDraft ? "border-ring bg-selected hover:bg-selected" : undefined}
        onClick={() => {
          onChoose(choice.isOfDraft);
        }}
      >
        {choice.label}
      </ConsoleButton>
    ))}
  </div>
);

interface DraftProps extends Pick<Props, "when" | "onTaken"> {
  readonly version: SavedTask;
}

/** What the draft would get of a version, and the button that takes it. */
export function BesideDraft({ version, when, onTaken }: DraftProps) {
  const { taskId } = version;
  const now = draft.useSnapshot().value?.tasks.get(taskId);
  if (!now) {
    return <Help>The draft does not have the task.</Help>;
  }
  if (changedFields(now, version).length === 0) {
    return <Help>The draft has this version.</Help>;
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2.5">
        <DropButton
          small
          look="draft"
          asked={{ taskId, taken: { version, when, seen: now.versionId } }}
          onDone={onTaken}
        >
          Take into the draft
        </DropButton>
        <Help className="min-w-[200px] flex-1">{takenNote}</Help>
      </div>
      <Compared before={now} after={version} />
    </>
  );
}

/** The lines that differ, or all of a version that has no other beside it. */
export function Compared({ before, after }: { readonly before: SavedTask | null; readonly after: SavedTask | null }) {
  const fields = before && after ? changedFields(before, after) : [];
  return before && after && fields.length === 0 ? (
    <Help>Both versions read the same.</Help>
  ) : (
    <TaskChanges {...{ before, after, fields }} nameOf={namesInEither()} />
  );
}
