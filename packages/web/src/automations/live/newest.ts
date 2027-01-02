import { type ListSavedRunsParams, listSavedRuns } from "@quasit/api/internal";

import { via } from "../../api/client.js";
import { usePoll } from "../../reads/hooks.js";
import { listRefreshMs } from "../../runs/use-list.js";

/** What the newest run came to, and when it got its turn, or `null` where there is none. */
export type NewestRun = { readonly status: string; readonly startedAt: number } | null;

/** The newest run that fits. A page can be empty though others follow. */
export async function newestRun(query: Pick<ListSavedRunsParams, "automation" | "status">): Promise<NewestRun> {
  let page = await listSavedRuns({ ...query, limit: 1 }, { via });
  while (!page.runs[0] && page.next !== undefined) {
    page = await listSavedRuns({ ...query, limit: 1, after: page.next }, { via });
  }
  const run = page.runs[0];
  return run ? { status: run.status, startedAt: run.dequeuedAt ?? run.createdAt } : null;
}

/** The newest run of each automation, read again while `active`, or `undefined` while it is not known. */
export function useNewestRuns(
  ids: readonly string[],
  active: boolean,
): (automationId: string) => NewestRun | undefined {
  const load = () => Promise.all(ids.map(automation => newestRun({ automation }).catch(() => undefined)));
  const runs = usePoll(load, listRefreshMs, active, ids.join());
  return (automationId: string) => runs.data?.[ids.indexOf(automationId)];
}
