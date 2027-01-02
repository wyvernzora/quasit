import { expect, it, vi } from "vitest";

import type { CaseResult } from "../../../src/saved/review/reviewing.js";
import { contextIdOf } from "../../../src/saved/check/context.js";
import type { CheckResult } from "../../../src/saved/check/result.js";
import type { CheckSubject } from "../../../src/saved/check/subject.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { collected } from "../../support/saved/checking.js";
import { checkedAs, checker, heldChecker } from "../../support/saved/checks.js";
import { scheduledAutomation } from "../../support/saved/operating.js";
import { runner } from "../../support/saved/preparations.js";
import {
  createCase,
  opened,
  prepareOtherwise,
  type ReviewWorkspace,
  reviewWorkspace,
} from "../../support/saved/reviewing.js";
import { id } from "../../support/saved/saving.js";
import { withPostgres } from "../../support/store/database.js";

withPostgres("examining a review", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** A task with a case in the draft, and a review that asks for the case. */
  async function withCase() {
    const workspace = await reviewWorkspace(url(), opening);
    const { tasks } = await workspace.edit(createTask("a"));
    const taskId = tasks[0]?.taskId ?? "";
    const [one] = (await workspace.edit(createCase(taskId, "one"))).cases;
    const { caseId = "", versionId = "" } = one ?? {};
    const review = opened(await workspace.open({ caseIds: [caseId] }));
    const passed: CaseResult = {
      ...{ caseId, versionId, snapshotId: review.snapshotId, contextId: contextIdOf(workspace.context()) },
      ...{ outcome: "passed", resultId: "r1" },
    };
    return { workspace, taskId, caseId, review, passed };
  }

  it("finishes it with the check of its candidate, whatever is saved meanwhile", async () => {
    const workspace = await reviewWorkspace(url(), opening);
    const { tasks } = await workspace.edit(createTask("a"));
    const taskId = tasks[0]?.taskId ?? "";
    const { reviewId, snapshotId, expiresAt } = opened(await workspace.open());
    const held = heldChecker();
    await workspace.setClock(1_000);
    const examining = workspace.examine(reviewId, { check: held.check });
    const subject = await held.begun(0);
    await workspace.edit(createTask("b", "broken"));
    expect(await collected(workspace, snapshotId)).toBe(false);
    held.answer(0, checkedAs(subject));

    const examination = await examining;
    expect(subject.snapshotId).toBe(snapshotId);
    expect(examination).toMatchObject({ state: "finished", view: { changes: { tasks: [{ taskId }] }, required: [] } });
    expect(await workspace.reviews()).toMatchObject([
      { validation_id: subject.attemptId, expires_at: String(expiresAt) },
    ]);
    const again = vi.fn(checker());
    expect(await workspace.examine(reviewId, { check: again })).toEqual(examination);
    expect(again).not.toHaveBeenCalled();
  });

  it("leaves it as it is while something stands against the candidate", async () => {
    const { workspace, taskId, caseId, review, passed } = await withCase();
    const outcomeOf = async (...results: CaseResult[]) => {
      workspace.results.splice(0, Infinity, ...results);
      const examined = await workspace.examine(review.reviewId);
      return examined.state === "unfinished" ? examined.view.cases[0]?.outcome : examined.state;
    };
    const check = checker(id(taskId));
    const broken = await workspace.examine(review.reviewId, { check });
    expect(broken).toMatchObject({ state: "unfinished", report: { tasks: [{ findings: [{}] }] } });
    expect(await workspace.reviews()).toMatchObject([{ validation_id: null, basis: null }]);

    expect(await outcomeOf()).toBe("unknown");
    const kept = (await workspace.evidence()).map(({ id: validationId }) => validationId);
    expect(await workspace.reviews()).toMatchObject([{ validation_id: kept[0], basis: null }]);
    expect(await outcomeOf({ ...passed, outcome: "unsupported" })).toBe("unsupported");
    for (const other of [{ versionId: "v0" }, { snapshotId: "s0" }, { contextId: "x0" }, { caseId: "c0" }]) {
      expect(await outcomeOf({ ...passed, ...other })).toBe("unknown");
    }
    expect(await workspace.evidence()).toHaveLength(1);
    prepareOtherwise();
    expect(await outcomeOf()).toBe("unknown");
    expect(await workspace.evidence()).toHaveLength(2);
    expect(await workspace.reviews()).not.toMatchObject([{ validation_id: kept[0] }]);

    // Both looks check anew, and only the evidence of the one that finishes the review may stay.
    prepareOtherwise("a third");
    const late = Promise.withResolvers<CaseResult[]>();
    const asked = vi.spyOn(workspace.reviewing, "caseResults").mockReturnValueOnce(late.promise);
    const overtaken = workspace.examine(review.reviewId);
    await vi.waitFor(() => {
      expect(asked).toHaveBeenCalled();
    }, 30_000);
    expect(await outcomeOf(passed)).toBe("finished");
    late.resolve([]);
    expect(await overtaken).toMatchObject({ state: "finished" });
    workspace.results.splice(0);
    expect(await workspace.examine(review.reviewId)).toMatchObject({
      view: { cases: [{ caseId, outcome: "passed", resultId: "r1" }] },
    });
  });

  it("is stopped by what the candidate newly breaks, and not by what was blocked before", async () => {
    const workspace = await reviewWorkspace(url(), opening);
    const inputSchemaText = '{"type":"object","properties":{"items":{"type":"array"}}}';
    const saved = await workspace.edit({ ...createTask("a"), inputSchemaText }, createTask("b"));
    const [a = "", b = ""] = ["a", "b"].map(
      name => saved.tasks.find(({ taskId }) => taskId === taskIdOf(name))?.taskId,
    );
    await workspace.publish();
    const automations = [scheduledAutomation("w1", a), scheduledAutomation("off", b, { enabled: false })];
    await workspace.setSettings({ automations, server: { failureTaskId: "gone" } });
    const prepare = (snapshotId: string) =>
      workspace.coordinator(runner().prepare).prepare({ snapshotId, tasks: "all" });
    await prepare(saved.draftId);
    const examined = async () => {
      const { reviewId, snapshotId } = opened(await workspace.open());
      await prepare(snapshotId);
      return workspace.examine(reviewId);
    };
    const gone = (taskId: string) => ({ code: "unknown_task", kind: "task", id: taskId });
    const blocked = [{ automationId: null, blockers: [gone("gone")] }];

    await workspace.edit(
      { op: "editTask", taskId: a, source: "export default () => 2;\n" },
      { op: "deleteTask", taskId: b, cases: [], confirm: true },
    );
    const moves = [{ automationId: "off" }, { automationId: "w1", action: true, timer: false }];
    expect(await examined()).toMatchObject({
      state: "finished",
      view: { automations: { moves, broken: [], blocked } },
    });
    const [finished] = await workspace.reviews();
    expect(JSON.parse(String(finished?.basis))).toMatchObject({ basis: { blocked: [null] } });

    await workspace.edit({ op: "deleteTask", taskId: a, cases: [], confirm: true });
    const broken = [{ ...gone(a), automationId: "w1" }];
    expect(await examined()).toMatchObject({ state: "unfinished", view: { automations: { broken, blocked } } });
  });

  it("finishes nothing once what it was opened against is another", async () => {
    const { workspace, review, passed } = await withCase();
    expect(await workspace.examine(review.reviewId)).toMatchObject({ state: "unfinished" });
    await workspace.publish();
    expect(await workspace.examine(review.reviewId)).toEqual({ state: "conflict", reason: "live" });
    workspace.results.push(passed);
    expect(await workspace.examine(review.reviewId)).toEqual({ state: "conflict", reason: "live" });
    expect(await workspace.reviews()).toMatchObject([{ basis: null }]);
  });

  const hostFailed = (subject: CheckSubject): CheckResult => ({
    ...{ state: "unavailable", attemptId: subject.attemptId, reason: "timeout" },
  });

  it.for<[what: string, told: object, change?: (workspace: ReviewWorkspace) => unknown]>([
    ["fails on the host", { state: "unavailable", reason: "timeout" }],
    ["was given up", { state: "unavailable" }, workspace => workspace.setClock(600_000)],
    [
      "ends in another context",
      { state: "conflict", reason: "context" },
      workspace => {
        workspace.setContext({ generations: { ...workspace.context().generations, permissions: "2" } });
      },
    ],
    ["ends after the review", { state: "refused", reason: "not_found" }, workspace => workspace.setClock(3_600_000)],
  ])("says what is so when its check %s", async ([, told, change]) => {
    const { workspace, review } = await withCase();
    const held = heldChecker();
    const examining = workspace.examine(review.reviewId, { check: held.check });
    const subject = await held.begun(0);
    await change?.(workspace);
    held.answer(0, change ? checkedAs(subject) : hostFailed(subject));
    expect(await examining).toEqual(told);
  });

  it("tells nobody but its actor of it, and that one only until it is over", async () => {
    const { workspace, review } = await withCase();
    const check = vi.fn(checker());
    const missing = { state: "refused", reason: "not_found" };
    expect(await workspace.examine(review.reviewId, { actor: "ben", check })).toEqual(missing);
    expect(await workspace.examine("other", { check })).toEqual(missing);
    workspace.publishers.delete("ann");
    expect(await workspace.examine(review.reviewId)).toEqual({ state: "refused", reason: "unauthorized" });
    workspace.publishers.add("ann");
    await workspace.setClock(3_600_000);
    expect(await workspace.examine(review.reviewId, { check })).toEqual(missing);
    expect(check).not.toHaveBeenCalled();
  });
});
