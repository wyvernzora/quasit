import { expect, it, vi } from "vitest";

import type { PreparationOutcome, PreparationRequest } from "../../../../src/saved/prepare/outcome.js";
import type { Queryable } from "../../../../src/store/queryable.js";
import { collectSnapshots } from "../../../../src/store/saved/collect.js";
import { decisions } from "../../../support/durable/decisions.js";
import { completed, createTask } from "../../../support/durable/saves.js";
import { nameOfTask, taskIdOf } from "../../../support/saved/by-name.js";
import { askedTest, selectionOf } from "../../../support/saved/checking.js";
import { checkedAs, checker, checkWorkspace, staying } from "../../../support/saved/checks.js";
import type { CheckSubject } from "../../../../src/saved/check/subject.js";
import { productOf, runner } from "../../../support/saved/preparations.js";
import { id } from "../../../support/saved/saving.js";
import { withPostgres } from "../../../support/store/database.js";

type Outcome = PreparationOutcome | { readonly state: "busy" };

withPostgres("the tasks of a check", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** `a` calls `b`, and `c` neither. The checker finds nothing, and `answer` is what comes of each preparation. */
  async function checking(answer?: (request: PreparationRequest) => Outcome) {
    const workspace = await checkWorkspace(url(), opening);
    const edits = [createTask("a", "// a\n", [{ alias: "callee", select: "b" }]), createTask("b"), createTask("c")];
    const { result } = completed(await workspace.save({ edits }));
    const versions = result.tasks.map(({ taskId, versionId }) => ({ taskId, versionId }));
    const { prepare, requests } = runner(answer);
    const subjects: CheckSubject[] = [];
    const checks = workspace.checks(
      subject => {
        subjects.push(subject);
        return Promise.resolve(checkedAs(subject));
      },
      { preparation: workspace.coordinator(prepare) },
    );
    const taskOf = (name: string) => id(result.tasks.find(({ taskId }) => taskId === taskIdOf(name))?.taskId ?? "");
    return { workspace, checks, requests, subjects, taskOf, versions, snapshotId: result.draftId };
  }

  const products = (subject: CheckSubject | undefined) =>
    Object.fromEntries((subject?.tasks ?? []).map(({ id, product }) => [nameOfTask(id), product]));

  it("are prepared as far as its scope reaches, and it is of what they came to", async () => {
    const { workspace, checks, requests, subjects, taskOf, snapshotId } = await checking();
    const ask = (scope?: Parameters<typeof selectionOf>[2]) =>
      checks.selections.check(selectionOf("ann", snapshotId, scope), staying());
    expect(await ask(askedTest(taskOf("a")))).toMatchObject({ state: "checked" });
    expect(requests.map(({ taskId }) => nameOfTask(taskId)).toSorted()).toEqual(["a", "b"]);
    const digests = Object.fromEntries(
      requests.map(request => [nameOfTask(request.taskId), productOf(request).digest]),
    );
    expect(products(subjects[0])).toEqual({ ...digests, c: null });
    expect(await ask()).toMatchObject({ state: "checked" });
    expect(requests.map(({ taskId }) => nameOfTask(taskId)).slice(2)).toEqual(["c"]);
    expect(Object.values(products(subjects[1]))).not.toContain(null);
    expect(await workspace.evidence()).toHaveLength(2);
  });

  it("go to the checker also where its author has to correct one", async () => {
    const { checks, subjects, snapshotId } = await checking(request => {
      const subject = { kind: "task", taskId: request.taskId, field: "source" } as const;
      const diagnostic = { subject, code: "syntax", message: "It does not parse" };
      return nameOfTask(request.taskId) === "b" ? { state: "refused", diagnostic } : productOf(request);
    });
    await checks.selections.check(selectionOf("ann", snapshotId), staying());
    expect(products(subjects[0])).toMatchObject({ a: expect.any(String) as string, b: null });
  });

  it.each<[string, Outcome]>([
    ["timeout", { state: "unavailable", reason: "timeout" }],
    ["busy", { state: "busy" }],
  ])("keep it from being made if nothing is known of one, as after %s", async (reason, outcome) => {
    const { workspace, checks, requests, subjects, snapshotId } = await checking(request =>
      nameOfTask(request.taskId) === "b" ? outcome : productOf(request),
    );
    await checks.draft.wake();
    await checks.selections.check(selectionOf("ann", snapshotId), staying());
    expect(workspace.failures).toMatchObject([{ reason }, { name: "CheckUnavailable" }]);
    expect(new Set(requests.map(({ taskId }) => nameOfTask(taskId)))).toEqual(new Set(["a", "b", "c"]));
    expect(subjects).toEqual([]);
    expect(await workspace.checkAttempts()).toEqual([]);
    expect(await workspace.evidence()).toEqual([]);
    expect(await workspace.feedback()).toBeUndefined();
    expect(await workspace.pendingCheck()).toMatchObject({ snapshotId });
  });

  it.each(["prepared", "read"])("are of no check any more once their snapshot went while one was %s", async when => {
    const { workspace, requests, taskOf, versions } = await checking();
    const { saving, save, coordinator, failures } = workspace;
    /** Save another version of `b` and delete the draft before it, once. */
    const replace = vi
      .fn<() => Promise<void>>(() => Promise.resolve())
      .mockImplementationOnce(async () => {
        const edit = { op: "editTask", taskId: taskOf("b"), source: "// other\n" };
        completed(await save({ versions, edits: [edit] }));
        expect(await saving.decide(({ db }) => collectSnapshots(db, 100))).toMatchObject({ taskVersions: 1 });
      });
    const query: Queryable["query"] = async (text, values) => {
      await (when === "read" && text.includes("authored FROM quasit_task_version") && replace());
      return saving.reads.query(text, values);
    };
    const prepare = async (request: PreparationRequest) => {
      requests.push(request);
      await (when === "prepared" && nameOfTask(request.taskId) === "b" && replace());
      return productOf(request);
    };
    const { draft } = workspace.checks(checker(), { reads: { query }, preparation: coordinator(prepare) });
    await draft.wake();
    expect(replace).toHaveBeenCalled();
    expect(failures).toEqual([]);
    await draft.wake();
    expect(await workspace.pendingCheck()).toBeUndefined();
  });

  it("are not prepared where the versions of the snapshot are too large to tell what they call", async () => {
    const { workspace, checks, requests, subjects, taskOf, snapshotId } = await checking();
    // Each is one that could be prepared, and together they are over what one check may read.
    await workspace.pool.query("UPDATE quasit_task_version SET authored = convert_to(repeat('x', 30000000), 'UTF8')");
    const refused = { state: "unavailable", reason: "selection_too_large" };
    for (const scope of [askedTest(taskOf("b")), { kind: "review" }] as const) {
      expect(await checks.selections.check(selectionOf("ann", snapshotId, scope), staying())).toEqual(refused);
    }
    await checks.draft.wake();
    const failure = { name: "CheckUnavailable", reason: "selection_too_large" };
    expect(workspace.failures).toMatchObject([failure, failure, failure]);
    expect([...requests, ...subjects]).toEqual([]);
    expect(await workspace.checkAttempts()).toEqual([]);
    expect(await workspace.evidence()).toEqual([]);
    expect(await workspace.feedback()).toBeUndefined();
    expect(await workspace.pendingCheck()).toMatchObject({ snapshotId });
  });
});
