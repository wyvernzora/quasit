import type { ChildProcess } from "node:child_process";
import { subscribe, unsubscribe } from "node:diagnostics_channel";

import { expect, it, onTestFinished, vi } from "vitest";

import { UnknownCommitError } from "../../../../dist/store/lock/decision.js";
import { TaskPreparer } from "../../../../dist/saved/prepare/worker/preparer.js";
import type { CoordinatorOptions } from "../../../../src/saved/prepare/attempt/coordinator.js";
import type { PreparationRequest } from "../../../../src/saved/prepare/outcome.js";
import { saveDraft } from "../../../../src/saved/save/save.js";
import { readProduct } from "../../../../src/store/saved/products/outcomes.js";
import { decisions, replace, thrownBy } from "../../../support/durable/decisions.js";
import { completed, createTask, createTasks } from "../../../support/durable/saves.js";
import {
  heldRunner,
  onlyResult,
  preparationWorkspace,
  productOf,
  runner,
  start,
  throughDecisions,
} from "../../../support/saved/preparations.js";
import { id } from "../../../support/saved/saving.js";
import { withPostgres } from "../../../support/store/database.js";

// A process that loads the real formats can take seconds to start on a loaded machine.
vi.setConfig({ testTimeout: 30_000 });

const unknownCommit = { thrown: expect.any(UnknownCommitError) as Error };

/** The real preparer, with the requests that it gets. */
function realPreparer() {
  const preparer = new TaskPreparer();
  onTestFinished(() => preparer.close());
  const prepare = vi.fn((request: PreparationRequest) => preparer.prepare(request));
  return { prepare, versions: () => prepare.mock.calls.map(([{ versionId }]) => versionId as string) };
}

/** A preparer whose process is killed as soon as it was sent a task. */
function heldProcess() {
  const preparer = new TaskPreparer();
  onTestFinished(() => preparer.close());
  const begun = Promise.withResolvers<undefined>();
  const children: ChildProcess[] = [];
  const listen = (message: unknown) => children.push((message as { process: ChildProcess }).process);
  subscribe("child_process", listen);
  onTestFinished(() => void unsubscribe("child_process", listen));
  return {
    prepare: (request: PreparationRequest) => {
      const outcome = preparer.prepare(request);
      begun.resolve(undefined);
      return outcome;
    },
    begun: begun.promise,
    kill: () => {
      children.forEach(child => child.kill("SIGKILL"));
    },
  };
}

const crashingRunner = () => vi.fn<CoordinatorOptions["prepare"]>().mockRejectedValue(new Error("The runner crashed"));

withPostgres("the preparation of tasks by one server after another", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const workspaceOf = () => preparationWorkspace(url(), opening);

  it("refuses no contract for a process that was killed while it had the task", async () => {
    const workspace = await workspaceOf();
    const contract = { limitsText: '{"maxTokens":-1}' };
    const { result } = completed(await workspace.save({ edits: [{ ...createTask("a", "loop"), ...contract }] }));
    const [a] = result.tasks;
    const asked = await workspace.pending(a?.taskId);
    const killed = heldProcess();
    const early = workspace.coordinator(killed.prepare).prepare(asked);
    await killed.begun;
    killed.kill();
    expect(onlyResult(await early)).toMatchObject({ state: "unavailable", reason: "exited" });
    expect(await workspace.outcomes()).toEqual([]);

    await workspace.setClock(60_000);
    const { prepare } = realPreparer();
    expect(onlyResult(await workspace.coordinator(prepare).prepare(asked))).toMatchObject({
      state: "refused",
      diagnostic: { subject: { field: "limitsText" }, code: "invalid_limit" },
    });
  });

  it("keeps what one had prepared, beside a neighbour that its author still has to correct", async () => {
    const workspace = await workspaceOf();
    const { good, bad } = await createTasks(workspace, ["good", "bad"]);
    const first = realPreparer();
    const early = workspace.coordinator(first.prepare);
    expect(onlyResult(await early.prepare(await workspace.pending(bad?.taskId)))).toMatchObject({ state: "prepared" });
    const edit = async (versionId: string | undefined, source: string) => {
      const task = { taskId: bad?.taskId, versionId };
      const edits = [{ op: "editTask", taskId: bad?.taskId, source }];
      return completed(await workspace.save({ versions: [task], edits })).result.tasks[0]?.versionId;
    };
    const broken = await edit(bad?.versionId, "export default () => {");
    const { snapshotId, tasks } = await workspace.pending(good?.taskId, bad?.taskId);
    const kept = onlyResult(await early.prepare({ snapshotId, tasks: tasks.slice(0, 1) }));

    const next = await workspace.restart();
    const second = realPreparer();
    const selection = await workspace.coordinator(second.prepare, next).prepare({ snapshotId, tasks });
    expect(second.versions()).toEqual([broken]);
    const members = selection.state === "selected" ? selection.members : [];
    expect(members).toHaveLength(2);
    expect(members).toContainEqual({ ...good, result: kept });
    expect(members).toContainEqual({
      taskId: bad?.taskId,
      versionId: broken,
      result: {
        state: "refused",
        diagnostic: {
          subject: { kind: "task", taskId: bad?.taskId, field: "source" },
          ...{ code: "TS1005", message: "'}' expected.", line: 1, column: 23 },
        },
      },
    });
    // Refused for good, and so not tried again.
    await workspace.coordinator(second.prepare, next).prepare({ snapshotId, tasks });
    expect(second.versions()).toEqual([broken]);
  });

  it("takes over a version that its author corrected", async () => {
    const workspace = await workspaceOf();
    const { prepare } = realPreparer();
    const coordinator = workspace.coordinator(prepare);
    const [task] = completed(await workspace.save({ edits: [createTask("a", "export default (")] })).result.tasks;
    const taskId = task?.taskId;
    expect(onlyResult(await coordinator.prepare(await workspace.pending(taskId)))).toMatchObject({ state: "refused" });
    await workspace.save({
      versions: [{ taskId, versionId: task?.versionId }],
      edits: [{ op: "editTask", taskId, source: "export default (n: number) => n;\n" }],
    });
    expect(onlyResult(await coordinator.prepare(await workspace.pending(taskId)))).toMatchObject({ state: "prepared" });
    const [request] = prepare.mock.calls.at(-1) ?? [];
    const product = request && (await readProduct(workspace.pool, request));
    expect(product?.artifact.payload).toEqual({ source: "export default (n) => n;\n" });
  });

  /** Ask for the version of a new task, and lose the answer to the commit that stores its product. */
  async function losingFinish(commit: Parameters<typeof replace>[2]) {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const asked = await workspace.pending(a?.taskId);
    const { prepare, begun, answer } = heldRunner();
    const preparing = thrownBy(workspace.coordinator(prepare).prepare(asked));
    const request = await begun(0);
    replace(workspace.session, "COMMIT", commit);
    answer(0, productOf(request));
    expect(await preparing).toMatchObject(unknownCommit);
    await workspace.stores.lost;
    return { workspace, asked, request };
  }

  it("finds a result whose commit was not confirmed, and prepares it no second time", async () => {
    const { workspace, asked, request } = await losingFinish(async query => {
      await query("COMMIT");
      throw new Error("Query read timeout");
    });
    const next = await workspace.restart();
    const { prepare, requests } = runner();
    const { digest } = productOf(request);
    expect(onlyResult(await workspace.coordinator(prepare, next).prepare(asked))).toEqual({
      state: "prepared",
      digest,
    });
    expect(requests).toEqual([]);
  });

  it("prepares again after its claim ran out where the commit never arrived", async () => {
    const { workspace, asked } = await losingFinish(() => Promise.reject(new Error("Query read timeout")));
    const next = await workspace.restart();
    const { prepare, requests } = runner();
    const coordinator = workspace.coordinator(prepare, next);
    expect(await workspace.outcomes()).toEqual([]);
    expect(onlyResult(await coordinator.prepare(asked))).toEqual({ state: "busy" });
    await workspace.setClock(61_000);
    expect(onlyResult(await coordinator.prepare(asked))).toMatchObject({ state: "prepared" });
    expect(requests).toHaveLength(1);
  });

  it("takes the same result a second time, and rejects another one", async () => {
    const workspace = await workspaceOf();
    const { a, b } = await createTasks(workspace, ["a", "b"]);
    for (const [task, source] of [
      [a, undefined],
      [b, "another"],
    ] as const) {
      const asked = await workspace.pending(task?.taskId);
      const { prepare, begun, answer } = heldRunner();
      const coordinator = workspace.coordinator(prepare);
      const late = coordinator.prepare(asked);
      const outcome = thrownBy(late);
      const request = await begun(0);
      await workspace.setClock(61_000);
      const next = coordinator.prepare(asked);
      await begun(1);
      const product = productOf(request);
      answer(1, product);
      const stored = onlyResult(await next);
      expect(stored).toEqual({ state: "prepared", digest: product.digest });
      const before = await workspace.outcomes();
      answer(0, productOf(request, source));
      if (source === undefined) {
        expect(onlyResult(await late)).toEqual(stored);
      } else {
        const message = "A saved task was prepared with another result before";
        expect(await outcome).toMatchObject({ thrown: { message } });
      }
      expect(await workspace.outcomes()).toEqual(before);
      await workspace.setClock(0);
    }
  });

  it("starts nothing on a claim whose commit was not confirmed", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const { prepare, requests } = runner();
    const asked = await workspace.pending(a?.taskId);
    replace(workspace.session, "COMMIT", async query => {
      await query("COMMIT");
      throw new Error("Query read timeout");
    });
    expect(await thrownBy(workspace.coordinator(prepare).prepare(asked))).toMatchObject(unknownCommit);
    const next = await workspace.restart();
    expect(onlyResult(await workspace.coordinator(prepare, next).prepare(asked))).toEqual({ state: "busy" });
    expect(requests).toEqual([]);
  });

  it("shows a whole result or none, and keeps the claim when storing one fails", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const failure = new Error("The write failed");
    const stored: unknown[] = [];
    const saving = throughDecisions(workspace.saving, async (send, text, values) => {
      const answer = await send(text, values);
      if (text.startsWith("INSERT INTO quasit_task_outcome")) {
        // Another session sees nothing of it yet.
        stored.push(answer.rowCount, await workspace.outcomes());
        throw failure;
      }
      return answer;
    });
    const asked = await workspace.pending(a?.taskId);
    const outcome = await thrownBy(workspace.coordinator(runner().prepare, { saving }).prepare(asked));
    expect(outcome).toMatchObject({ thrown: { cause: failure } });
    expect(stored).toEqual([1, []]);
    expect(await workspace.outcomes()).toEqual([]);
    expect(await workspace.attempts()).toMatchObject([{ claimed: true, failures: 0 }]);
  });

  it("gives up after three attempts, whichever servers made them, until someone asks for more", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const asked = await workspace.pending(a?.taskId);
    const taskId = id(a?.taskId ?? "");
    const failing = runner(() => ({ state: "unavailable", reason: "exited" }));
    const first = workspace.coordinator(failing.prepare);
    const waiting = { state: "unavailable", reason: "exited", retryAt: start + 1_000, isExhausted: false };
    expect(onlyResult(await first.prepare(asked))).toEqual(waiting);
    await workspace.setClock(999);
    expect(onlyResult(await first.prepare(asked))).toEqual(waiting);
    expect(failing.requests).toHaveLength(1);
    expect(await first.allowAgain(asked.snapshotId, taskId)).toBe(false);

    // This one ends before it can say that it failed.
    await workspace.setClock(1_000);
    const crashing = workspace.coordinator(crashingRunner());
    expect(await thrownBy(crashing.prepare(asked))).toMatchObject({ thrown: { message: "The runner crashed" } });
    const next = await workspace.restart();
    const second = workspace.coordinator(failing.prepare, next);
    await workspace.setClock(65_999);
    const abandoned = { ...waiting, reason: "abandoned", retryAt: start + 66_000 };
    expect(onlyResult(await second.prepare(asked))).toEqual(abandoned);
    await workspace.setClock(66_000);
    const exhausted = { state: "unavailable", reason: "exited", isExhausted: true };
    expect(onlyResult(await second.prepare(asked))).toEqual(exhausted);
    expect(failing.requests).toHaveLength(2);

    await workspace.setClock(100_000_000);
    const last = await workspace.restart();
    const working = runner();
    const third = workspace.coordinator(working.prepare, last);
    // A later draft with the same version gets no new attempts.
    completed(await saveDraft(last.saving, await workspace.command({ edits: [createTask("b")] })));
    expect(onlyResult(await third.prepare(await workspace.pending(taskId)))).toEqual(exhausted);
    expect(working.requests).toEqual([]);
    expect(await third.allowAgain("gone", taskId)).toBe(false);
    expect(await third.allowAgain(asked.snapshotId, taskId)).toBe(true);
    expect(await third.allowAgain(asked.snapshotId, taskId)).toBe(false);
    expect(onlyResult(await third.prepare(asked))).toMatchObject({ state: "prepared" });
    expect(await third.allowAgain(asked.snapshotId, taskId)).toBe(false);
    expect(await workspace.attempts()).toEqual([]);
  });

  it("gives up after three attempts that all ended without a word", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const asked = await workspace.pending(a?.taskId);
    const prepare = crashingRunner();
    const coordinator = workspace.coordinator(prepare);
    for (const index of [0, 1, 2, 3, 4]) {
      await workspace.setClock(index * 100_000);
      await thrownBy(coordinator.prepare(asked));
    }
    expect(onlyResult(await coordinator.prepare(asked))).toEqual({
      state: "unavailable",
      reason: "abandoned",
      isExhausted: true,
    });
    expect(prepare).toHaveBeenCalledTimes(3);
  });
});
