import { cn } from "../../components/ui/utils.js";
import { ConsoleButton } from "../../controls/button.js";
import { Help, Panel, PanelTitle } from "../../controls/panel.js";
import { shortCommit } from "../../runs/words.js";

import { committedText } from "./commit-time.js";
import type { HistoryCommit } from "./pages.js";

interface Props {
  readonly commits: readonly HistoryCommit[];
  readonly selected: string | undefined;
  readonly onSelect: (commit: string) => void;
  /** Older commits follow, which the button at the foot reads; `undefined` when none do. */
  readonly onMore: (() => void) | undefined;
}

const row =
  "flex min-h-[34px] w-full items-start gap-2 rounded-[5px] px-2 py-1 text-left hover:bg-accent " +
  "aria-[current=true]:bg-selected aria-[current=true]:shadow-[inset_0_0_0_1.5px_var(--ring)]";

/** The commits that changed a task, newest first, each by its short name, the first line of its message and its date. */
export function HistoryList({ commits, selected, onSelect, onMore }: Props) {
  const now = Date.now();
  return (
    <Panel role="region" aria-label="Published commits">
      <PanelTitle>Published commits</PanelTitle>
      <Help>Every commit that changed this task.</Help>
      {commits.map(({ commit, message, committedAt }) => (
        <button
          key={commit}
          type="button"
          aria-current={commit === selected}
          className={cn(row)}
          onClick={() => {
            onSelect(commit);
          }}
        >
          <span className="font-mono text-[12.5px] font-semibold">{shortCommit(commit)}</span>
          <span>
            <span className="block">{message}</span>
            <span className="block text-[12.5px] text-muted-foreground">{committedText(committedAt, now)}</span>
          </span>
        </button>
      ))}
      {onMore && (
        <ConsoleButton className="self-start" onClick={onMore}>
          Show older commits
        </ConsoleButton>
      )}
    </Panel>
  );
}
