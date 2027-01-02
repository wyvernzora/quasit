import { monitorEventLoopDelay } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import { decisions } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { selectionOf } from "../../support/saved/checking.js";
import { staying } from "../../support/saved/checks.js";
import { openedWorkspace } from "../../support/saved/opened-checks.js";
import { objectOf } from "../../support/saved/selections.js";
import { withPostgres } from "../../support/store/database.js";

// Two hundred tasks are saved, prepared one after the other and checked twice.
vi.setConfig({ testTimeout: 180_000 });

/** Far less than these checks compute, and far more than a busy machine keeps a thread waiting. */
const longestPause = 500;
const taskCount = 200;

const nameOf = (index: number) => "t" + String(index).padStart(3, "0");

/** It uses the results of the four after it, as far as there are any. */
function callerOf(index: number) {
  const targets = [1, 2, 3, 4].map(after => index + after).filter(target => target < taskCount);
  const uses = targets.map(target => `  (await tools.${nameOf(target)}({})).count.toFixed();`);
  const source = `import type { Context } from "./types.js";
export default async (_: object, { tools }: Context) => {
${uses.join("\n")}
  return { count: 1 };
};
`;
  const links = targets.map(target => ({ alias: nameOf(target), select: nameOf(target) }));
  return {
    ...createTask(nameOf(index), source, links),
    outputSchemaText: JSON.stringify(objectOf({ count: "number" })),
  };
}

/** Do something during which this thread has to stay free. */
async function aside(act: () => Promise<unknown>) {
  const delay = monitorEventLoopDelay({ resolution: 5 });
  delay.enable();
  // It counts nothing before its first turn.
  await sleep(50);
  await act();
  await sleep(50);
  delay.disable();
  expect(delay.count).toBeGreaterThan(5);
  expect(delay.max / 1e6).toBeLessThan(longestPause);
}

withPostgres("the opened checks of a large workspace", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("leave the thread of the server free, for a small edit as for all 200 tasks", async () => {
    const workspace = await openedWorkspace(url(), opening);
    const server = workspace.open(workspace.saving);
    const review = async (snapshotId: string) => {
      const answer = await server.selections.check(selectionOf("ann", snapshotId), staying());
      expect(answer).toMatchObject({ state: "checked", validation: expect.anything() as unknown });
    };
    const edits = Array.from({ length: taskCount }, (_, index) => callerOf(index));
    const first = await server.save({ edits });
    await aside(() => workspace.settled());
    await aside(() => review(first.result.draftId));

    // Four call it, and it calls the two after it.
    const edited = taskCount - 3;
    const { taskId = "", versionId = "" } =
      first.result.tasks.find(({ taskId }) => taskId === taskIdOf(nameOf(edited))) ?? {};
    const source = callerOf(edited).source + "// edited\n";
    const edit = { versions: [{ taskId, versionId }], edits: [{ op: "editTask", taskId, source }] };
    await server.save(edit);
    await aside(() => workspace.settled());
    const feedback = await workspace.feedback();
    expect(feedback?.scope.coverage).toMatchObject({ changed: [taskId] });
    expect(feedback?.report.tasks).toHaveLength(7);
    expect(workspace.prepare).toHaveBeenCalledTimes(taskCount + 1);
    expect(workspace.failures).toEqual([]);
  });
});
