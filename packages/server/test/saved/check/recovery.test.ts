import { expect, it } from "vitest";

import type { CheckFailure, CheckResult } from "../../../src/saved/check/result.js";
import type { CheckSubject } from "../../../src/saved/check/subject.js";
import type { UnavailableReason } from "../../../src/saved/prepare/outcome.js";
import { decisions } from "../../support/durable/decisions.js";
import { completed, createTask, createTasks } from "../../support/durable/saves.js";
import { selectionOf } from "../../support/saved/checking.js";
import { checkedAs, checker, checkWorkspace, heldChecker, reportOn, staying } from "../../support/saved/checks.js";
import { withPostgres } from "../../support/store/database.js";

const leaseMs = 120_000;

withPostgres("the checks of one server after another", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  async function savedOnce() {
    const workspace = await checkWorkspace(url(), opening);
    const { a } = await createTasks(workspace, ["a"]);
    const { snapshotId } = await workspace.pending(a?.taskId);
    return { workspace, checks: workspace.checks, snapshotId };
  }

  it("go on from the pending check once the claim of a server that closed in the middle of it ran out", async () => {
    const { workspace, checks } = await savedOnce();
    const held = heldChecker();
    const { draft } = checks(held.check);
    const unfinished = draft.wake();
    const subject = await held.begun(0);
    draft.close();
    const next = await workspace.restart();
    const pending = await workspace.pendingCheck();
    expect(pending).toMatchObject({ scope: { draft: 1n } });

    const tooEarly = checks(checker(), next).draft;
    await tooEarly.wake();
    // It would try again after a second.
    tooEarly.close();
    // The claim of the first one still holds, for all that anyone can tell.
    expect(await workspace.pendingCheck()).toEqual(pending);
    await workspace.setClock(leaseMs);
    held.answer(0, checkedAs(subject));
    await unfinished;
    expect(await workspace.feedback()).toBeUndefined();
    await checks(checker(), next).draft.wake();
    expect(await workspace.pendingCheck()).toBeUndefined();
    const feedback = await workspace.feedback();
    expect(feedback).toMatchObject({ scope: { draft: 1n } });
    expect(feedback?.attemptId).not.toBe(subject.attemptId);
  });

  it.each<UnavailableReason>(["timeout", "out_of_memory", "exited", "failed"])(
    "store nothing after %s, and go on with a neighbour and then with the same",
    async reason => {
      const { workspace, checks, snapshotId } = await savedOnce();
      const held = heldChecker();
      const { draft, selections } = checks(held.check);
      const saving = draft.wake();
      const subject = await held.begun(0);
      const review = selections.check(selectionOf("ann", snapshotId), staying());
      held.answer(0, { state: "unavailable", attemptId: subject.attemptId, reason });
      await saving;
      expect(workspace.failures).toMatchObject([{ message: `The checker gave no answer: ${reason}` }]);
      expect(await workspace.pendingCheck()).toMatchObject({ snapshotId });
      expect(await workspace.feedback()).toBeUndefined();
      const neighbour = await held.begun(1);
      // The claim of the first one was given up.
      expect(await workspace.checkAttempts()).toMatchObject([{ attempt_id: neighbour.attemptId }]);
      held.answer(1, checkedAs(neighbour));
      expect(await review).toMatchObject({ state: "checked" });
      const again = draft.wake();
      held.answer(2, checkedAs(await held.begun(2)));
      await again;
      expect(await workspace.pendingCheck()).toBeUndefined();
      expect(await workspace.feedback()).toMatchObject({ snapshotId });
    },
  );

  it("store nothing of an answer that is none, or that a crash took the place of", async () => {
    const { workspace, checks, snapshotId } = await savedOnce();
    const held = heldChecker();
    const { selections } = checks(held.check);
    const ask = () => selections.check(selectionOf("ann", snapshotId), staying());
    const answers = [
      (at: number, subject: Awaited<ReturnType<typeof held.begun>>) => {
        held.answer(at, { ...checkedAs(subject), attemptId: "another" });
      },
      (at: number, subject: Awaited<ReturnType<typeof held.begun>>) => {
        const none = { findings: [], omitted: 0 };
        held.answer(at, {
          state: "checked",
          attemptId: subject.attemptId,
          report: { tasks: [], cases: [], workspace: none },
        });
      },
      (at: number) => {
        held.fail(at, new Error("The checker crashed"));
      },
    ];
    const none = { state: "unavailable", reason: "malformed_answer" };
    for (const [at, answer] of answers.entries()) {
      const asked = ask();
      answer(at, await held.begun(at));
      expect(await asked).toEqual([none, none, { state: "unavailable" }][at]);
      expect(workspace.failures).toHaveLength(at + 1);
      expect(await workspace.checkAttempts()).toEqual([]);
    }
    expect(await workspace.evidence()).toEqual([]);
    const asked = ask();
    held.answer(3, checkedAs(await held.begun(3)));
    expect(await asked).toMatchObject({ state: "checked" });
  });

  it.each<[string, (subject: CheckSubject) => unknown]>([
    ["has another state", subject => ({ ...checkedAs(subject), state: "partial" })],
    ["has no state", subject => ({ attemptId: subject.attemptId, report: reportOn(subject) })],
    ["is nothing", () => undefined],
    ["is a failure of another attempt", () => ({ state: "unavailable", attemptId: "another", reason: "timeout" })],
    [
      "is a failure for more than a reason",
      ({ attemptId }) => ({ state: "unavailable", attemptId, reason: "at /key" }),
    ],
  ])("take an answer that %s for none, and do not ask again at once", async (_, answer) => {
    const { workspace, checks, snapshotId } = await savedOnce();
    const held = heldChecker();
    const { draft, selections } = checks(held.check);
    const saving = draft.wake();
    held.answer(0, answer(await held.begun(0)) as CheckResult);
    await saving;
    const review = selections.check(selectionOf("ann", snapshotId), staying());
    held.answer(1, answer(await held.begun(1)) as CheckResult);
    expect(await review).toEqual({ state: "unavailable", reason: "malformed_answer" });
    expect(await workspace.pendingCheck()).toMatchObject({ snapshotId });
    expect(await workspace.feedback()).toBeUndefined();
    expect(await workspace.evidence()).toEqual([]);
    expect(await workspace.checkAttempts()).toEqual([]);
    const message = "The checker gave no answer: malformed_answer";
    expect(workspace.failures).toMatchObject([{ message }, { message }]);
    expect(held.subjects).toHaveLength(2);
  });

  it("tell whoever asked why nothing is known, and store nothing of it", async () => {
    const { workspace, checks, snapshotId } = await savedOnce();
    const reasons: CheckFailure[] = ["busy", "context_changed", "selection_too_large", "report_too_large"];
    for (const reason of [...reasons, "damaged_record"] as const) {
      const { selections } = checks(({ attemptId }) => Promise.resolve({ state: "unavailable", attemptId, reason }));
      const asked = selections.check(selectionOf("ann", snapshotId), staying());
      expect(await asked).toEqual({ state: "unavailable", reason });
    }
    expect(await workspace.evidence()).toEqual([]);
    expect(await workspace.checkAttempts()).toEqual([]);
  });

  it("tell that the record of a case cannot be read, before anything is claimed", async () => {
    const { workspace, checks } = await savedOnce();
    const edits = [createTask("b"), { op: "createCase", taskName: "b", name: "one", inputText: "{}" }];
    const { result } = completed(await workspace.save({ edits }));
    await workspace.pool.query("UPDATE quasit_case_version SET authored = 'none'");
    const held = heldChecker();
    const asked = checks(held.check).selections.check(selectionOf("ann", result.draftId), staying());
    expect(await asked).toEqual({ state: "unavailable", reason: "damaged_record" });
    expect(held.subjects).toEqual([]);
  });

  it("go on without a checker that does not come to an end", async () => {
    const { workspace, checks, snapshotId } = await savedOnce();
    const { selections } = checks(() => new Promise(() => undefined), { checkTimeoutMs: 50 });
    const asked = selections.check(selectionOf("ann", snapshotId), staying());
    expect(await asked).toEqual({ state: "unavailable", reason: "timeout" });
    expect(await workspace.checkAttempts()).toEqual([]);
  });

  it("take turns, so that a review ends while saves keep coming", async () => {
    const { workspace, checks, snapshotId } = await savedOnce();
    const held = heldChecker();
    const { draft, selections } = checks(held.check);
    const wakes = [draft.wake()];
    await held.begun(0);
    const review = selections.check(selectionOf("ann", snapshotId), staying());
    await expect.poll(async () => (await workspace.pins()).length, { timeout: 15_000 }).toBe(1);
    for (const name of ["b", "c"]) {
      completed(await workspace.save({ edits: [createTask(name)] }));
      wakes.push(draft.wake());
    }
    held.answer(0, checkedAs(await held.begun(0)));
    const second = await held.begun(1);
    expect(second.scope).toEqual({ kind: "review" });
    held.answer(1, checkedAs(second));
    expect(await review).toMatchObject({ state: "checked" });
    const last = await held.begun(2);
    expect(last.scope).toMatchObject({ kind: "save", draft: 3n });
    held.answer(2, checkedAs(last));
    await Promise.all(wakes);
    expect(await workspace.feedback()).toMatchObject({ scope: { draft: 3n } });
    expect(held.subjects).toHaveLength(3);
  });
});
