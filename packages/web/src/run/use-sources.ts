import { useCallback, useRef, useState } from "react";

import { describe, get } from "../api/client.js";
import { named } from "../api/paths.js";

import { noSources, type SourceFiles, type SourceLoad, type Sources, withSource } from "./source.js";

/**
 * The sources of a run's tasks, each loaded once on request and kept by task name for as long as the run is open, so
 * that moving between calls does not ask again. A refusal is kept too; the run's commit does not change.
 */
export function useSources(runId: string) {
  const [sources, setSources] = useState<Sources>(noSources);
  const asked = useRef(new Set<string>());
  const load = useCallback(
    (task: string) => {
      if (asked.current.has(task)) {
        return;
      }
      asked.current.add(task);
      const keep = (loaded: SourceLoad) => {
        setSources(now => withSource(now, task, loaded));
      };
      keep({ loading: true });
      get<SourceFiles>(named("/runs/" + encodeURIComponent(runId) + "/source/", task)).then(
        ({ files }) => {
          keep({ files });
        },
        (error: unknown) => {
          keep({ error: describe(error) });
        },
      );
    },
    [runId],
  );
  return { sources, load };
}
