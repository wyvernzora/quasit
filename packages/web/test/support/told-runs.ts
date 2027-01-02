import type { RunCall, SavedRun, ToldRun } from "@quasit/api/internal";

import { targetOf } from "./task-code.js";

export const calledAs = (path: string, given: Partial<RunCall> = {}): RunCall => ({
  ...{ kind: "invocation", path, name: "support/route", driver: "typescript", status: "succeeded", startedAt: 100 },
  ...{ retries: [], children: [], target: targetOf(given.name ?? "support/route"), ...given },
});

const tasks = [{ taskId: "t1", versionId: "v1", name: "support/route" }];

/** A run that a person started with `{ ticket: 1 }`, and that ended, but for what is given. */
export const toldRun = (
  run: Partial<SavedRun> = {},
  { tree = { calls: [calledAs("0", { input: { ticket: 1 } })] }, ...given }: Partial<Omit<ToldRun, "run">> = {},
): ToldRun => ({
  run: {
    ...{ runId: "r1", status: "succeeded", rawStatus: "SUCCESS", createdAt: 50, dequeuedAt: 100, completedAt: 200 },
    ...{ task: "support/route", origin: "request", ...run },
  },
  ...{ selection: { state: "proven", snapshotId: "s1", rootTaskId: "t1", tasks }, incomplete: [], tree, ...given },
});
