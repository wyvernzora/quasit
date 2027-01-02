import { useEffect, useRef, useState } from "react";

import { describe } from "../../api/client.js";
import { readHistory, type ReadHistory } from "../../saved/history.js";

interface Shown {
  readonly history?: ReadHistory;
  readonly error?: string;
  readonly isReading?: boolean;
}

/** What changed a task, read from the newest on again once another set is live. The answer to an older request is dropped. */
export function useHistory(taskId: string, liveSnapshotId: string | undefined) {
  const [shown, setShown] = useState<Shown>({});
  const requests = useRef(0);
  const read = async (soFar?: ReadHistory) => {
    requests.current += 1;
    const request = requests.current;
    setShown(({ history }) => ({ ...(history && { history }), isReading: true }));
    const outcome = await readHistory(taskId, soFar).then(
      history => ({ history }),
      (error: unknown) => ({ error: describe(error) }),
    );
    if (request === requests.current) {
      setShown(({ history }) => ({ ...(history && { history }), ...outcome }));
    }
  };
  useEffect(() => void read(), [taskId, liveSnapshotId]);
  return {
    ...shown,
    readAgain: () => void read(),
    readEarlier: () => {
      // What is read from the newest on would be dropped for a page that follows what was there before.
      if (!shown.isReading) {
        void read(shown.history);
      }
    },
  };
}
