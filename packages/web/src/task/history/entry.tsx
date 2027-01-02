import { useRef, useState } from "react";

import { Chip } from "../../controls/chip.js";
import { momentText } from "../../version/words.js";

import { GoBack } from "./go-back.js";
import type { HistoryRow } from "./rows.js";
import { Versions } from "./versions.js";

interface Props {
  readonly taskId: string;
  readonly row: HistoryRow;
}

/** One change of a task, which opens to what it changed. Its message is cut to a line until then. */
export function HistoryEntry({ taskId, row }: Props) {
  const [isOpen, setIsOpen] = useState(false);
  const summary = useRef<HTMLElement>(null);
  const { change, word, isLive } = row;
  const when = momentText(change.activatedAt, Date.now());
  return (
    <details
      onToggle={({ currentTarget }) => {
        setIsOpen(currentTarget.open);
      }}
      className="min-w-0 py-2.5"
    >
      <summary ref={summary} className="cursor-pointer">
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 align-middle">
          <span className="font-semibold">{when}</span>
          <Chip>{word}</Chip>
          {isLive && <Chip tone="ok">Live</Chip>}
        </span>
        <span
          className={"block text-[12.5px] text-ink-2 " + (isOpen ? "wrap-anywhere whitespace-pre-wrap" : "truncate")}
        >
          {change.message}
        </span>
      </summary>
      {isOpen && (
        <>
          <GoBack {...{ taskId, change }} />
          <Versions
            {...{ taskId, row, when }}
            // The button that had the focus goes once the draft has the version.
            onTaken={() => summary.current?.focus()}
          />
        </>
      )}
    </details>
  );
}
