import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { DraftFeed, type DraftFeedOptions } from "../../../../src/saved/check/draft/feed.js";
import { type CheckExecution, type CheckOutcome, SavedCheckQueue } from "../../../../src/saved/check/queue.js";
import { removeCheck } from "../../../../src/store/saved/draft/check.js";
import type { Queryable } from "../../../../src/store/queryable.js";
import { decisions } from "../../../support/durable/decisions.js";
import { completed, createTask, createTasks } from "../../../support/durable/saves.js";
import { checkingWorkspace, type CheckingWorkspace } from "../../../support/saved/checking.js";
import { staying } from "../../../support/saved/checks.js";
import { withPostgres } from "../../../support/store/database.js";

describe("the feed of the draft's checks, by the clock", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 0 });
    onTestFinished(() => {
      vi.useRealTimers();
    });
  });

  const request = { snapshotId: "s1", contextId: "x1", scope: { kind: "save", draft: 1n, coverage: "all" } } as const;
  const execution = { ...request, attemptId: "attempt" };
  const failed: CheckOutcome<unknown> = { status: "unavailable", execution, cause: new Error("The checker crashed") };
  const finished: CheckOutcome<unknown> = { status: "finished", execution, result: undefined };

  /** A feed without a database, where each check ends at once as `state` says, and when each was asked for. */
  function timed(outcome: CheckOutcome<unknown>) {
    const state: { outcome: CheckOutcome<unknown>; read?: ReturnType<Queryable["query"]> } = { outcome };
    const times: number[] = [];
    const row = { ...request, draft: "1", changed: null, callers: null };
    const feed = new DraftFeed({
      decide: () => Promise.resolve(request) as Promise<never>,
      reads: {
        query: () =>
          state.read ?? Promise.resolve({ rows: state.outcome.status === "finished" ? [] : [row], rowCount: 1 }),
      },
      rules: {
        mayCheck: () => Promise.reject(new Error("unused")),
        contextOf: () => Promise.reject(new Error("unused")),
      },
      queue: {
        request: () => {
          times.push(Date.now());
          return Promise.resolve(state.outcome);
        },
        withdrawSave: () => undefined,
      },
      onFailure: () => undefined,
    });
    onTestFinished(() => {
      feed.close();
    });
    return { feed, state, times };
  }

  it("tries again after a second, five, thirty and then every five minutes", async () => {
    const { feed, times } = timed(failed);
    await feed.wake();
    await vi.advanceTimersByTimeAsync(636_000);
    expect(times).toEqual([0, 1_000, 6_000, 36_000, 336_000, 636_000]);
  });

  it("starts with the shortest wait again once a check succeeded, whatever it still waited for", async () => {
    const { feed, state, times } = timed(failed);
    await feed.wake();
    await vi.advanceTimersByTimeAsync(36_000);
    state.outcome = finished;
    await feed.wake();
    state.outcome = failed;
    await feed.wake();
    times.length = 0;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(times).toEqual([37_000]);
  });

  it("tries again what a newer save waits for, though an older check learns later that nothing was left", async () => {
    const { feed, state, times } = timed(finished);
    const read = Promise.withResolvers<{ rows: []; rowCount: number }>();
    state.read = read.promise;
    const older = feed.wake();
    await vi.advanceTimersByTimeAsync(0);
    delete state.read;
    state.outcome = failed;
    await feed.wake();
    read.resolve({ rows: [], rowCount: 0 });
    await older;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(times).toEqual([0, 0, 1_000]);
  });

  it("does not try again what a newer save took the place of, which is no success either", async () => {
    const { feed, state, times } = timed({ status: "superseded" });
    await feed.wake();
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(times).toEqual([0]);
    state.outcome = failed;
    await feed.wake();
    await vi.advanceTimersByTimeAsync(1_000);
    state.outcome = { status: "superseded" };
    await feed.wake();
    state.outcome = failed;
    times.length = 0;
    await vi.advanceTimersByTimeAsync(34_000);
    expect(times).toEqual([3_606_000]);
  });
});

withPostgres("the feed of the draft's checks", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const workspaceOf = () => checkingWorkspace(url(), opening);

  /** A feed whose queue has `check` as its worker, with the coverage of each check and what kept one from being made. */
  function feeding(
    { stores, pool, rules }: CheckingWorkspace,
    check: (execution: CheckExecution) => Promise<unknown>,
    options: Partial<DraftFeedOptions> = {},
  ) {
    const executions: CheckExecution[] = [];
    const failures: unknown[] = [];
    const queue = new SavedCheckQueue({
      explicitLimit: 1,
      worker: execution => {
        executions.push(execution);
        return check(execution);
      },
    });
    const onFailure = (cause: unknown) => failures.push(cause);
    const feed = new DraftFeed({ decide: stores.decide, reads: pool, rules, queue, onFailure, ...options });
    onTestFinished(() => {
      feed.close();
    });
    return { feed, queue, executions, failures };
  }

  const finishing =
    ({ pool }: CheckingWorkspace) =>
    () =>
      removeCheck(pool);

  it("asks for what the draft waits for, and for nothing once it is checked", async () => {
    const workspace = await workspaceOf();
    const { feed, executions } = feeding(workspace, finishing(workspace));
    await feed.wake();
    expect(executions).toEqual([]);
    await createTasks(workspace, ["a"]);
    const pending = await workspace.pendingCheck();
    await feed.wake();
    await feed.wake();
    expect(executions).toHaveLength(1);
    expect(executions[0]).toMatchObject(pending ?? {});
  });

  it("has every task checked in the context of now after another one than the save's", async () => {
    const workspace = await workspaceOf();
    const { a } = await createTasks(workspace, ["a"]);
    const asked = await workspace.pendingCheck();
    expect(asked?.scope.coverage).toEqual({ changed: [a?.taskId], callers: [] });
    workspace.setContext({ connections: [] });
    const { feed, executions } = feeding(workspace, () => Promise.resolve());
    await feed.wake();
    const { contextId } = workspace.present.context;
    expect(contextId).not.toBe(asked?.contextId);
    const widened = { snapshotId: asked?.snapshotId, contextId, scope: { ...asked?.scope, coverage: "all" } };
    expect(executions).toMatchObject([widened]);
    expect(await workspace.pendingCheck()).toEqual(widened);
  });

  it("tries again by itself after a failure, but not at once", async () => {
    const workspace = await workspaceOf();
    await createTasks(workspace, ["a"]);
    const times: number[] = [];
    const done = Promise.withResolvers<undefined>();
    const { feed, failures } = feeding(workspace, async () => {
      if (times.push(performance.now()) === 1) {
        throw new Error("The checker crashed");
      }
      await removeCheck(workspace.pool);
      done.resolve(undefined);
    });
    await feed.wake();
    expect(failures).toMatchObject([{ message: "The checker crashed" }]);
    await done.promise;
    expect((times[1] ?? 0) - (times[0] ?? 0)).toBeGreaterThan(950);
    expect(await workspace.pendingCheck()).toBeUndefined();
  });

  it("asks for nothing that it found while it was closed", async () => {
    const workspace = await workspaceOf();
    await createTasks(workspace, ["a"]);
    const found = Promise.withResolvers<undefined>();
    const isOpen = Promise.withResolvers<undefined>();
    const decide: DraftFeedOptions["decide"] = async work => {
      const answer = await workspace.stores.decide(work);
      found.resolve(undefined);
      await isOpen.promise;
      return answer;
    };
    const { feed, executions } = feeding(workspace, finishing(workspace), { decide });
    const waking = feed.wake();
    await found.promise;
    feed.close();
    isOpen.resolve(undefined);
    await waking;
    expect(executions).toEqual([]);
    expect(await workspace.pendingCheck()).toBeDefined();
  });

  it("has nothing started that still waited its turn when it was closed", async () => {
    const workspace = await workspaceOf();
    await createTasks(workspace, ["a"]);
    const review = Promise.withResolvers<undefined>();
    const { feed, queue, executions } = feeding(workspace, () => review.promise);
    const reviewed = queue.request({ snapshotId: "s1", contextId: "x1", scope: { kind: "review" } }, staying());
    const asked = vi.spyOn(queue, "request");
    const waking = feed.wake();
    await expect.poll(() => asked.mock.calls.length).toBe(1);
    feed.close();
    review.resolve(undefined);
    await Promise.all([reviewed, waking]);
    expect(executions.map(({ scope }) => scope.kind)).toEqual(["review"]);
    expect(await workspace.pendingCheck()).toBeDefined();
  });

  it("leaves a save saved, and its check to be made, when the database cannot be asked", async () => {
    const workspace = await workspaceOf();
    const lost = new Error("Lost the database lock");
    const { feed, failures } = feeding(workspace, finishing(workspace), { decide: () => Promise.reject(lost) });
    const { result } = completed(await workspace.save({ edits: [createTask("a")] }));
    await expect(feed.wake()).resolves.toBeUndefined();
    expect(failures).toEqual([lost]);
    expect(await workspace.members()).toMatchObject({ names: ["a"] });
    expect(await workspace.pendingCheck()).toMatchObject({ snapshotId: result.draftId });
  });
});
