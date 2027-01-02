import { useState } from "react";

import { Help } from "../../controls/panel.js";
import { changeLine } from "../../review/field-words.js";
import { TaskChanges } from "../../review/changes/task-changes.js";
import { namesInEither } from "../../tasks/linked.js";

import type { TaskChange } from "./change.js";

interface Props {
  readonly change: TaskChange;
  readonly title: string;
}

/**
 * What is lost of a task, folded: its lines beside those that are published, and the names of its cases. Nothing is of
 * one that comes back.
 */
export function Lost({ change, title }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const { before, after, fields, changedCases } = change;
  const line = after ? changeLine(change, changedCases.length) : "Comes back";
  const summary = (
    <>
      {title} <span className="text-[12.5px] text-muted-foreground">{line}</span>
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
          <TaskChanges {...{ before, after, fields }} nameOf={namesInEither()} />
          {changedCases.length > 0 && (
            <Help className="[overflow-wrap:anywhere]">
              Saved test cases: {changedCases.map(({ name }) => name).join(", ")}
            </Help>
          )}
        </div>
      )}
    </details>
  );
}
