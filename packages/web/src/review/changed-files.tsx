import { useMemo } from "react";

import { Panel, PanelTitle } from "../controls/panel.js";
import type { FileChange } from "../task/history/file-changes.js";
import { fileDiff } from "../task/history/file-diff.js";

interface Props {
  readonly changes: readonly FileChange[];
  /** The path of the file the differences are narrowed to, if one is chosen. */
  readonly chosen: string | undefined;
  readonly onChoose: (path: string) => void;
}

const row =
  "flex min-h-[34px] w-full items-start rounded-[5px] px-2 py-1 text-left hover:bg-accent " +
  "aria-[current=true]:bg-selected aria-[current=true]:shadow-[inset_0_0_0_1.5px_var(--ring)]";

/**
 * The draft's changed files, one row each with how much it changes, as the History tab counts a file's lines. A row
 * narrows the differences to its file, and choosing it again shows them all.
 */
export function ChangedFiles({ changes, chosen, onChoose }: Props) {
  const stats = useMemo(() => changes.map(change => fileDiff(change).stat), [changes]);
  return (
    <Panel role="region" aria-label="Changed files">
      <PanelTitle>Changed files</PanelTitle>
      {changes.map((change, index) => (
        <button
          key={change.name}
          type="button"
          aria-current={change.name === chosen}
          className={row}
          onClick={() => {
            onChoose(change.name);
          }}
        >
          <span className="min-w-0">
            <span className="font-mono text-[12px] font-semibold [overflow-wrap:anywhere]">{change.label}</span>
            <span className="block text-[12.5px] text-muted-foreground">{stats[index]}</span>
          </span>
        </button>
      ))}
    </Panel>
  );
}
