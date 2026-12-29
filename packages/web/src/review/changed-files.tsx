import { useMemo } from "react";

import { Panel, PanelTitle } from "../controls/panel.js";
import type { FileChange } from "../task/history/file-changes.js";
import { fileDiff } from "../task/history/file-diff.js";

import type { Owned } from "./owners.js";

interface Props {
  readonly owned: readonly Owned[];
  /** What each of them changes, once the deployed commit's files are read. */
  readonly changes: readonly FileChange[] | undefined;
  /** The path of the file the differences are narrowed to, if one is chosen. */
  readonly chosen: string | undefined;
  readonly onChoose: (path: string) => void;
}

const row =
  "flex min-h-[34px] w-full items-start rounded-[5px] px-2 py-1 text-left hover:bg-accent " +
  "aria-[current=true]:bg-selected aria-[current=true]:shadow-[inset_0_0_0_1.5px_var(--ring)]";

/**
 * The draft's changed files, one row each with how much it changes, as the History tab counts a file's lines, once
 * that is known. A row then narrows the differences to its file, and choosing it again shows them all.
 */
export function ChangedFiles({ owned, changes, chosen, onChoose }: Props) {
  const stats = useMemo(() => changes?.map(change => fileDiff(change).stat), [changes]);
  return (
    <Panel role="region" aria-label="Changed files">
      <PanelTitle>Changed files</PanelTitle>
      {owned.map(({ path, label }, index) => (
        <button
          key={path}
          type="button"
          disabled={changes === undefined}
          aria-current={path === chosen}
          className={row}
          onClick={() => {
            onChoose(path);
          }}
        >
          <span className="min-w-0">
            <span className="font-mono text-[12px] font-semibold [overflow-wrap:anywhere]">{label}</span>
            <span className="block text-[12.5px] text-muted-foreground">{stats?.[index]}</span>
          </span>
        </button>
      ))}
    </Panel>
  );
}
