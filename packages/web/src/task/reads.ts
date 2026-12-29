import { useEffect, useRef, useState } from "react";

import { listContracts } from "../api/workspace.js";
import { useCheck } from "../draft/check.js";
import { useDraftState } from "../draft/store.js";
import { useRead } from "../reads/use-read.js";
import type { TaskEntry } from "../tasks/entries.js";

import { checkedPath } from "./may-call/calls.js";

interface Page {
  readonly task: TaskEntry;
  /** The commit the tasks were read at, when the server runs one. */
  readonly commit: string | undefined;
  /** Whether the Overview tab is in view. */
  readonly overview: boolean;
  /** Whether the Code tab is in view. */
  readonly code: boolean;
}

/**
 * What a task's tabs read once for all of them: the tools' contracts and the check of the working state, first when a
 * tab that shows them is, again when the commit the server runs changes, and on a working tree each time such a tab is
 * shown again; never on a timer. The check is made again as the working state changes, once the Code tab was shown or,
 * for a task whose code it reads for calls, while the Overview tab is.
 */
export function useTaskReads({ task, commit, overview, code }: Page) {
  const key = commit ?? "";
  const checksCalls = overview && checkedPath(task) !== undefined;
  const checksCode = useOpened(code) && task.path !== undefined;
  const contracts = useRead(listContracts, useOpened(overview || code) ? key : undefined);
  const check = useCheck(checksCalls || checksCode ? key : undefined, useDraftState());
  const overviewReads = checksCalls ? [contracts.reload, check.reread] : [contracts.reload];
  // One for both tabs: what the first of them read is old by the time the other is shown.
  const shownBefore = useRef(false);
  useReadAgainWhenShown({ shown: overview, commit, reads: overviewReads, shownBefore });
  useReadAgainWhenShown({ shown: code, commit, reads: [contracts.reload, check.reread], shownBefore });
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
  /** Whether the reads were made before, kept by the caller when several tabs share them. */
  readonly shownBefore?: { current: boolean };
}

/** On a working tree, which has no commit and changes on disk unseen, makes `reads` again each time a tab shows again. */
export function useReadAgainWhenShown({ shown, commit, reads, shownBefore: shared }: ShownReads) {
  const own = useRef(false);
  const shownBefore = shared ?? own;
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
