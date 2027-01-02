import { useState } from "react";

import { Chip } from "../../controls/chip.js";
import { momentText } from "../../version/words.js";

import type { HistoryRow } from "./rows.js";
import { Versions } from "./versions.js";

interface Props {
  readonly taskId: string;
  readonly row: HistoryRow;
}

/** One change of a task, which opens to what it changed. Its message is cut to a line until then. */
export function HistoryEntry({ taskId, row }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const { change, word, isLive } = row;
  return (
    <details
      onToggle={({ currentTarget }) => {
        setIsOpen(currentTarget.open);
      }}
      className="min-w-0 py-2.5"
    >
      <summary className="cursor-pointer">
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 align-middle">
          <span className="font-semibold">{momentText(change.activatedAt, Date.now())}</span>
          <Chip>{word}</Chip>
          {isLive && <Chip tone="ok">Live</Chip>}
        </span>
        <span
          className={"block text-[12.5px] text-ink-2 " + (isOpen ? "wrap-anywhere whitespace-pre-wrap" : "truncate")}
        >
          {change.message}
        </span>
      </summary>
      {isOpen && <Versions taskId={taskId} row={row} />}
    </details>
  );
}
