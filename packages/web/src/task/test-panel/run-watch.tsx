import { useEffect, useState } from "react";

import { get, type RunAnswer } from "../../api/client.js";
import { runPath } from "../../api/paths.js";
import { usePoll } from "../../reads/hooks.js";
import { runRefreshMs } from "../../run/page.js";

/** Why a test's run could not be read, and how to read it again. */
export interface WatchFailure {
  readonly error: string;
  readonly retry: () => void;
}

interface Props {
  readonly runId: string;
  readonly shown: boolean;
  readonly onAnswer: (answer: RunAnswer) => void;
  /** Called with the failure of the last read, or with none once a read succeeds. */
  readonly onFailure: (failure: WatchFailure | undefined) => void;
}

/**
 * A test's run, read as the run page reads a run: again every two seconds while it runs and the tab is shown. A read
 * that fails stops the reads, since a run that is gone stays gone, until the failure's retry reads again.
 */
export function RunWatch({ runId, shown, onAnswer, onFailure }: Props) {
  const [running, setRunning] = useState(true);
  const [failed, setFailed] = useState(false);
  const trace = usePoll(() => get<RunAnswer>(runPath(runId)), runRefreshMs, running && shown && !failed, runId);
  const status = trace.data?.run.status;
  if (status !== undefined && (status === "running") !== running) {
    setRunning(status === "running");
  }
  if ((trace.error !== undefined) !== failed) {
    setFailed(trace.error !== undefined);
  }
  useEffect(() => {
    if (trace.data) {
      onAnswer(trace.data);
    }
  }, [trace.data]);
  useEffect(() => {
    onFailure(trace.error === undefined ? undefined : { error: trace.error, retry: trace.reload });
  }, [trace.error]);
  return null;
}
