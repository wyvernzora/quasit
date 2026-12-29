import { useEffect, useRef, useState } from "react";

import { listContracts } from "../api/workspace.js";
import { useCheck } from "../draft/check.js";
import { useDraftState } from "../draft/store.js";
import { useRead } from "../reads/use-read.js";
import type { TaskEntry } from "../tasks/entries.js";

interface Page {
  readonly task: TaskEntry;
  /** The commit the tasks were read at, when the server runs one. */
  readonly commit: string | undefined;
  /** Whether the Code tab is in view. */
  readonly code: boolean;
}

/**
 * What a task's tabs read once for all of them: the tools' contracts and the check of the working state, first when a
 * tab that shows them is, again when the commit the server runs changes, and on a working tree each time such a tab is
 * shown again; never on a timer. The check is made again as the working state changes.
 */
export function useTaskReads({ task, commit, code }: Page) {
  const key = useOpened(code) ? (commit ?? "") : undefined;
  const contracts = useRead(listContracts, key);
  const check = useCheck(task.path === undefined ? undefined : key, useDraftState());
  useReadAgainWhenShown({ shown: code, commit, reads: [contracts.reload, check.reread] });
  return { contracts, check };
}

export type TaskReads = ReturnType<typeof useTaskReads>;

/** Whether a tab has been shown, which it stays once it has. */
export function useOpened(shown: boolean) {
  const [opened, setOpened] = useState(false);
  if (shown && !opened) {
    setOpened(true);
  }
  return opened;
}

interface ShownReads {
  readonly shown: boolean;
  readonly commit: string | undefined;
  readonly reads: readonly (() => void)[];
}

/** On a working tree, which has no commit and changes on disk unseen, makes `reads` again each time a tab shows again. */
export function useReadAgainWhenShown({ shown, commit, reads }: ShownReads) {
  const shownBefore = useRef(false);
  useEffect(() => {
    if (!shown) {
      return;
    }
    if (shownBefore.current && commit === undefined) {
      for (const read of reads) {
        read();
      }
    }
    shownBefore.current = true;
  }, [shown]);
}
