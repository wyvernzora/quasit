import { expect, it, onTestFinished, vi } from "vitest";

import { preparationAbis } from "../../../dist/saved/prepare/product.js";
import { liveTasks } from "../../../dist/saved/activate/effect/live-tasks.js";
import { situationOf } from "../../../dist/saved/activate/effect/situation.js";
import { emptySettings } from "../../../dist/saved/activate/settings/form.js";
import { runTerms } from "../../../dist/saved/admit/terms.js";
import { PreparationCoordinator } from "../../../dist/saved/prepare/attempt/coordinator.js";
import { preparationLimits } from "../../../dist/saved/prepare/limits.js";
import { prepareTask } from "../../../dist/saved/prepare/task.js";
import { provenRun } from "../../../dist/saved/read/proof.js";
import { taskFormats } from "../../../dist/server/drivers.js";
import { readEvidence } from "../../../dist/store/saved/validation/evidence.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { admittingWorkspace, prompt } from "../../support/saved/admitted-runs.js";
import { withPostgres } from "../../support/store/database.js";

// A process that loads the real formats can take seconds to start on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const calling = (name: string, ...called: readonly string[]) =>
  createTask(
    name,
    "export default () => ({});\n",
    called.map(select => ({ alias: select, select })),
  );

withPostgres("the terms of a live run", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("are what its proof finds, and there are none for products that nobody checked", async () => {
    const { pool, saving, root, liveSelectors } = await admittingWorkspace(url(), opening, [
      calling("root", "left", "right"),
      calling("left", "prompted"),
      calling("right", "prompted"),
      { ...createTask("prompted", prompt), driver: "inference", options: '{"model":"a/b"}' },
    ]);
    const selectors = await liveSelectors();
    const snapshotId = selectors.snapshot.id;
    const evidence = await readEvidence(pool, selectors.validation.id, { snapshotId, scope: { kind: "review" } });
    const checked = evidence?.subject.tasks ?? [];
    const terms = async () => {
      const situation = situationOf(emptySettings, await liveTasks(pool, snapshotId, [root]), [], []);
      return runTerms({ situation, checked, authorities: [] }, { kind: "live", root });
    };

    const outcome = await terms();
    const tasks = outcome.state === "allowed" ? outcome.terms.tasks : [];
    expect(tasks.map(({ name }) => name)).toEqual(["root", "left", "right", "prompted"]);
    const proven = await provenRun(pool, { ...selectors, tasks });
    expect(proven.tasks.map(({ selected }) => selected)).toEqual(tasks);

    // A later server prepares the same versions in another way.
    const { typescript } = preparationAbis;
    onTestFinished(() => void Object.assign(preparationAbis, { typescript }));
    Object.assign(preparationAbis, { typescript: "typescript-later" });
    const prepare = (request: Parameters<typeof prepareTask>[0]) =>
      Promise.resolve(prepareTask(request, taskFormats, preparationLimits));
    await new PreparationCoordinator({ ...saving, prepare }).prepare({ snapshotId, tasks: "all" });
    const refusals = tasks.slice(0, 3).map(({ id }) => ({ code: "not_checked", kind: "task", id }));
    expect(await terms()).toEqual({ state: "refused", refusals });
  });
});
