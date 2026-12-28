import { useCallback, useEffect, useState } from "react";

import { describe, get } from "../../api/client.js";

import { answered, asking, type HistoryAnswer, historyStart, nextRead } from "./pages.js";

/**
 * A task's history from `GET /history`, read only while `shown`: the first page, then each page that holds what the
 * tab needs, and any other page when `ask` is called with its cursor. A read that failed waits for `ask` again.
 */
export function useHistory(task: string, shown: boolean, wanted: string | undefined) {
  const [state, setState] = useState(() => historyStart(task));
  const ask = useCallback(
    (cursor: string) => {
      setState(previous => asking(previous, cursor));
      const query = new URLSearchParams({ task, ...(cursor !== "" && { cursor }) });
      get<HistoryAnswer>("/history?" + query.toString()).then(
        page => {
          setState(previous => answered(previous, task, cursor, { page }));
        },
        (error: unknown) => {
          setState(previous => answered(previous, task, cursor, { error: describe(error) }));
        },
      );
    },
    [task],
  );
  const idle = shown && state.asking === undefined && state.failed === undefined;
  const next = idle ? nextRead(state, wanted) : undefined;
  useEffect(() => {
    if (next !== undefined) {
      ask(next);
    }
  }, [next, ask]);
  return { state, ask };
}
