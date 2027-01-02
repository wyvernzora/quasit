import { useEffect, useState } from "react";

import type { ToldRun } from "@quasit/api/internal";

import { usePoll } from "../../reads/hooks.js";
import { runRefreshMs } from "../../run/page.js";
import { readRun } from "../../run/read.js";
import { isOngoing } from "../../runs/status.js";

/** Why a test's run could not be read, and how to read it again. */
export interface WatchFailure {
  readonly error: string;
  /** Whether the server has no such run. */
  readonly isGone: boolean;
  readonly retry: () => void;
}

interface Props {
  readonly runId: string;
  readonly shown: boolean;
  readonly onAnswer: (answer: ToldRun) => void;
  /** Called with the failure of the last read, or with none once a read succeeds. */
  readonly onFailure: (failure: WatchFailure | undefined) => void;
}

const goneText = "There is no run with this ID, or not any more.";

/** A test's run, read as the run page reads a run: again every two seconds until it has ended, while the tab is shown. */
export function RunWatch({ runId, shown, onAnswer, onFailure }: Props) {
  const [isFollowed, setFollowed] = useState(true);
  const { data: told, error: unread, reload } = usePoll(() => readRun(runId), runRefreshMs, isFollowed && shown, runId);
  const canChange = told === undefined || (told !== "gone" && isOngoing(told.run.status));
  if (canChange !== isFollowed) {
    setFollowed(canChange);
  }
  const isGone = told === "gone";
  const error = isGone ? goneText : unread;
  useEffect(() => {
    if (told && told !== "gone") {
      onAnswer(told);
    }
  }, [told]);
  useEffect(() => {
    onFailure(error === undefined ? undefined : { error, isGone, retry: reload });
  }, [error]);
  return null;
}
