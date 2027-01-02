import { useState } from "react";

import { Help } from "../../controls/panel.js";
import { changeLine } from "../../review/field-words.js";
import { TaskChanges } from "../../review/changes/task-changes.js";
import { namesInEither } from "../../tasks/linked.js";

import type { TaskChange } from "./change.js";

interface Props {
  readonly change: TaskChange;
  readonly title: string;
  /** Whether the task goes, so that all of it is lost and not what the draft changes. */
  readonly isWhole: boolean;
}

/**
 * What is lost of a task, folded: its lines beside those that are published, and the names of its cases. Nothing is of
 * one that comes back.
 */
export function Lost({ change, title, isWhole }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const { before, after, fields } = change;
  const cases = isWhole ? change.draftCases : change.changedCases;
  const line = after ? changeLine(change, cases.length) : "Comes back";
  const summary = (
    <>
      {title} {!isWhole && <span className="text-[12.5px] text-muted-foreground">{line}</span>}
    </>
  );
  if (!after) {
    return <span>{summary}</span>;
  }
  return (
    <details
      onToggle={({ currentTarget }) => {
        setIsOpen(currentTarget.open);
      }}
    >
      <summary className="cursor-pointer">{summary}</summary>
      {isOpen && (
        <div className="mt-2.5 flex min-w-0 flex-col gap-3">
          <TaskChanges {...{ after, fields }} before={isWhole ? null : before} nameOf={namesInEither()} />
          {cases.length > 0 && (
            <Help className="[overflow-wrap:anywhere]">
              Saved test cases: {cases.map(({ name }) => name).join(", ")}
            </Help>
          )}
        </div>
      )}
    </details>
  );
}
