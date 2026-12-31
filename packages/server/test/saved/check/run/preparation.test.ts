import { expect, it } from "vitest";

import type { PreparationOutcome, PreparationRequest } from "../../../../src/saved/prepare/outcome.js";
import { decisions } from "../../../support/durable/decisions.js";
import { completed, createTask } from "../../../support/durable/saves.js";
import { selectionOf } from "../../../support/saved/checking.js";
import { checkedAs, checkWorkspace, staying } from "../../../support/saved/checks.js";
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
    const { prepare, requests } = runner(answer);
    const subjects: CheckSubject[] = [];
    const checks = workspace.checks(
      subject => {
        subjects.push(subject);
        return Promise.resolve(checkedAs(subject));
      },
      { preparation: workspace.coordinator(prepare) },
    );
    const taskOf = (name: string) => id(result.tasks.find(task => task.name === name)?.taskId ?? "");
    return { workspace, checks, requests, subjects, taskOf, snapshotId: result.draftId };
  }

  const products = (subject: CheckSubject | undefined) =>
    Object.fromEntries((subject?.tasks ?? []).map(({ name, product }) => [name, product]));

  it("are prepared as far as its scope reaches, and it is of what they came to", async () => {
    const { workspace, checks, requests, subjects, taskOf, snapshotId } = await checking();
    const ask = (scope?: Parameters<typeof selectionOf>[2]) =>
      checks.selections.check(selectionOf("ann", snapshotId, scope), staying());
    expect(await ask({ kind: "test", root: taskOf("a") })).toMatchObject({ state: "checked" });
    expect(requests.map(({ name }) => name).toSorted()).toEqual(["a", "b"]);
    const digests = Object.fromEntries(requests.map(request => [request.name, productOf(request).digest]));
    expect(products(subjects[0])).toEqual({ ...digests, c: null });
    expect(await ask()).toMatchObject({ state: "checked" });
    expect(requests.map(({ name }) => name).slice(2)).toEqual(["c"]);
    expect(Object.values(products(subjects[1]))).not.toContain(null);
    expect(await workspace.evidence()).toHaveLength(2);
  });

  it("go to the checker also where its author has to correct one", async () => {
    const { checks, subjects, snapshotId } = await checking(request => {
      const subject = { kind: "task", taskId: request.taskId, field: "source" } as const;
      const diagnostic = { subject, code: "syntax", message: "It does not parse" };
      return request.name === "b" ? { state: "refused", diagnostic } : productOf(request);
    });
    await checks.selections.check(selectionOf("ann", snapshotId), staying());
    expect(products(subjects[0])).toMatchObject({ a: expect.any(String) as string, b: null });
  });

  it.each<[string, Outcome]>([
    ["timeout", { state: "unavailable", reason: "timeout" }],
    ["busy", { state: "busy" }],
    ["malformed_answer", { state: "prepared", bytes: new Uint8Array(1), digest: "0".repeat(64) as never }],
  ])("keep it from being made if nothing is known of one, as after %s", async (reason, outcome) => {
    const { workspace, checks, requests, subjects, snapshotId } = await checking(request =>
      request.name === "b" ? outcome : productOf(request),
    );
    await checks.draft.wake();
    await checks.selections.check(selectionOf("ann", snapshotId), staying());
    expect(workspace.failures).toMatchObject([{ reason }, { name: "CheckUnavailable" }]);
    expect(new Set(requests.map(({ name }) => name))).toEqual(new Set(["a", "b", "c"]));
    expect(subjects).toEqual([]);
    expect(await workspace.checkAttempts()).toEqual([]);
    expect(await workspace.evidence()).toEqual([]);
    expect(await workspace.feedback()).toBeUndefined();
    expect(await workspace.pendingCheck()).toMatchObject({ snapshotId });
  });

  it("are not prepared where the versions of the snapshot are too large to tell what they call", async () => {
    const { workspace, checks, requests, subjects, taskOf, snapshotId } = await checking();
    // Each is one that could be prepared, and together they are over what one check may read.
    await workspace.pool.query("UPDATE quasit_task_version SET authored = convert_to(repeat('x', 30000000), 'UTF8')");
    const refused = { state: "unavailable", reason: "selection_too_large" };
    for (const scope of [{ kind: "test", root: taskOf("b") }, { kind: "review" }] as const) {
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
