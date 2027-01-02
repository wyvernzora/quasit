import { expect, it, vi } from "vitest";

import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import type { CheckResult } from "../../../src/saved/check/result.js";
import type { CheckSubject } from "../../../src/saved/check/subject.js";
import type { ObjectId } from "../../../src/saved/identity/ids.js";
import { type Rechecking, type RecheckOutcome, recheckLive } from "../../../src/saved/recheck/accept.js";
import { readEvidence } from "../../../src/store/saved/validation/evidence.js";
import { decisions, type Query, replace, thrownBy } from "../../support/durable/decisions.js";
import { checker, reportOn, staying } from "../../support/saved/checks.js";
import { completed, mail, token, watching } from "../../support/saved/operations.js";
import { raiseAbis, type RecheckWorkspace, recheckWorkspace } from "../../support/saved/rechecking.js";
import { unasked } from "../../support/saved/subjects.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const later = { typescript: "typescript-later" };
const day = 24 * 3_600_000;

/** Do `work` once the check has ended, before anything is decided by it. */
const afterCheck = (rechecking: Rechecking, work: () => Promise<unknown>): Rechecking => ({
  ...rechecking,
  checks: {
    check: async (...given) => {
      const result = await rechecking.checks.check(...given);
      expect(result).toMatchObject({ state: "checked" });
      await work();
      return result;
    },
  },
});

/** Change these parts of the connection in the settings that are live, or none to have it as it was. Its secret comes along. */
const setMail = async (
  { change, mailId }: RecheckWorkspace,
  parts: { readonly address?: string; readonly tools?: readonly string[] } = {},
) => completed(await change([{ ...mail, connectionId: mailId, ...parts }, token]));

const unasking: Rechecking["checks"] = { check: () => Promise.reject(new Error("Nothing is to be checked")) };

const validationOf = (outcome: RecheckOutcome) => (outcome.state === "accepted" ? outcome.validationId : outcome.state);

const unavailable = ({ attemptId }: CheckSubject): Promise<CheckResult> =>
  Promise.resolve({ state: "unavailable", attemptId, reason: "exited" });

/** A check that could not ask the connection for the tool that the task calls, and assumed this interface. */
const assuming =
  (taskId: ObjectId, connection: ObjectId, contract = unasked.contract) =>
  (subject: CheckSubject): Promise<CheckResult> => {
    const report = reportOn(subject);
    const unresolved = [{ ...unasked, alias: "post", connection, contract }];
    const tasks = report.tasks.map(task => (task.taskId === taskId ? { ...task, unresolved } : task));
    return Promise.resolve({ state: "checked", attemptId: subject.attemptId, report: { ...report, tasks } });
  };

withPostgres("accepting a check of live code that is prepared otherwise", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("lets runs go on, also once the evidence has expired and on the next server", async () => {
    const workspace = await recheckWorkspace(url(), opening);
    expect(await recheckLive({ ...workspace.recheckingOn(), checks: unasking }, staying())).toEqual({
      state: "unneeded",
    });
    raiseAbis(later);
    await workspace.prepareLive();
    expect(await workspace.admission()).toEqual(["not_checked", "not_checked"]);

    const unchanging = async () => [
      (await workspace.rows()).filter(({ table }) => table !== "quasit_validation"),
      await workspace.reviews(),
    ];
    const before = await unchanging();
    // All was resolved when the code was published, so nobody has accepted any assumption.
    const { callerId, mailId } = workspace;
    expect(await recheckLive(workspace.recheckingOn(assuming(callerId, mailId)), staying())).toEqual({
      state: "refused",
      refusals: [{ code: "unacknowledged_edge", taskId: callerId }],
    });
    const outcome = await recheckLive(workspace.recheckingOn(), staying());
    const validationId = validationOf(outcome);
    expect(await workspace.accepted()).toEqual([{ publicationId: workspace.first.activationId, validationId }]);
    expect(await unchanging()).toEqual(before);
    expect(await workspace.admitted()).toMatchObject({ validation: { id: validationId } });

    await workspace.setClock(day);
    const { saving } = await workspace.restart();
    expect(await workspace.admitted()).toMatchObject({ validation: { id: validationId } });
    const again = { ...workspace.recheckingOn(checker(), saving), checks: unasking };
    expect(await recheckLive(again, staying())).toEqual(outcome);
  });

  it("accepts nothing that was checked before something else became so", async () => {
    const workspace = await recheckWorkspace(url(), opening);
    const { setContext, setClock, rowsOf, first } = workspace;
    raiseAbis(later);
    await workspace.prepareLive();
    // Done twice, it is as it was.
    const otherBytes = () =>
      rowsOf(`UPDATE quasit_task_outcome AS outcome SET product_digest = reverse(product_digest)
        FROM quasit_snapshot_task AS member WHERE member.version_id = outcome.version_id
          AND task_id = '${workspace.aloneId}' AND abi = '${later.typescript}'`);
    const { generations } = workspace.context();
    const applied = (given: typeof generations) => {
      setContext({ generations: given });
      return Promise.resolve();
    };
    const changes: Readonly<Record<string, readonly [() => Promise<unknown>, (() => Promise<unknown>)?]>> = {
      "the context": [() => applied({ ...generations, policy: "2" }), () => applied(generations)],
      "the time": [() => setClock(day), () => setClock(0)],
      "a product": [otherBytes, otherBytes],
      "the epoch": [() => rowsOf("UPDATE quasit_workspace SET restore_epoch = restore_epoch + 1")],
      "the settings": [() => setMail(workspace, { tools: [] })],
      "the code": [
        async () => {
          await workspace.edit({ op: "editTask", taskId: workspace.aloneId, source: "export default () => 2;\n" });
          await workspace.makeLive();
        },
      ],
    };
    // The rules that this server was given go by settings that are not live.
    const astray = { ...workspace.recheckingOn(), rules: workspace.rules };
    await expect(recheckLive(astray, staying())).rejects.toThrow("not of the settings that are live");
    for (const [what, [change, restore]] of Object.entries(changes)) {
      const outcome = await recheckLive(afterCheck(workspace.recheckingOn(), change), staying());
      expect(outcome, what).toEqual({ state: "changed" });
      await restore?.();
    }
    expect(await workspace.accepted()).toEqual([]);
    expect(await workspace.liveId()).not.toBe(first.activationId);
    // The new code was checked as it is prepared now.
    expect(await recheckLive(workspace.recheckingOn(), staying())).toEqual({ state: "unneeded" });
  });

  it("accepts one of two checks that were made at once, and answers both with it", async () => {
    const workspace = await recheckWorkspace(url(), opening);
    raiseAbis(later);
    const outcomes: RecheckOutcome[] = [];
    const overtaken = afterCheck(workspace.recheckingOn(), async () => {
      outcomes.push(await recheckLive(workspace.recheckingOn(), staying()));
    });
    outcomes.push(await recheckLive(overtaken, staying()));
    const [row] = await workspace.accepted();
    const accepted = { state: "accepted", validationId: row?.validationId };
    expect(outcomes).toEqual([accepted, accepted]);
    expect(await workspace.accepted()).toHaveLength(1);
    // That of the publication, and two of the same products.
    expect(
      (await workspace.evidence()).filter(({ snapshot_id: id }) => id === workspace.first.snapshotId),
    ).toHaveLength(3);
  });

  it("tells the next server of what was accepted though the answer of the commit was lost", async () => {
    const workspace = await recheckWorkspace(url(), opening);
    raiseAbis(later);
    const losing = watching(workspace.recheckingOn(), statement => {
      if (statement.startsWith("INSERT INTO quasit_abi_recheck")) {
        replace(workspace.session, "COMMIT", async (query: Query) => {
          await query("COMMIT");
          throw new Error("Query read timeout");
        });
      }
    });
    expect(await thrownBy(recheckLive(losing, staying()))).toEqual({ thrown: expect.any(UnknownCommitError) as Error });
    await workspace.stores.lost;
    const { saving } = await workspace.restart();
    const [row] = await workspace.accepted();
    const next = { ...workspace.recheckingOn(checker(), saving), checks: unasking };
    expect(await recheckLive(next, staying())).toEqual({ state: "accepted", validationId: row?.validationId });
  });

  it("leaves it to a person to accept what the publication was not reviewed with", async () => {
    const workspace = await recheckWorkspace(url(), opening, assuming);
    const { callerId, aloneId, promptedId, mailId, rowsOf } = workspace;
    raiseAbis(later);
    const otherBytes = () =>
      rowsOf("UPDATE quasit_task_outcome SET product_digest = reverse(product_digest) WHERE abi = 'inference-3'");
    const refusals = async (check: (subject: CheckSubject) => Promise<CheckResult>) => {
      const outcome = await recheckLive(workspace.recheckingOn(check), staying());
      return outcome.state === "refused" ? outcome.refusals : outcome;
    };
    // Each task that is prepared otherwise, and not the prompt.
    const exited = [aloneId, callerId].sort().map(taskId => ({ code: "exited", taskId }));
    expect(await refusals(unavailable)).toEqual(exited);
    expect(await refusals(checker(aloneId))).toEqual([{ code: "broken", taskId: aloneId }]);
    const unacknowledged = [{ code: "unacknowledged_edge", taskId: callerId }];
    const otherContract = "1".repeat(64) as typeof unasked.contract;
    expect(await refusals(assuming(callerId, mailId, otherContract))).toEqual(unacknowledged);
    // The same assumption, but of another server.
    await setMail(workspace, { address: "https://other.example.test/" });
    expect(await refusals(assuming(callerId, mailId))).toEqual(unacknowledged);
    await setMail(workspace);
    await otherBytes();
    expect(await refusals(assuming(callerId, mailId))).toEqual([{ code: "changed_product", taskId: promptedId }]);
    await otherBytes();

    // Three of these checks found nothing wrong, as that of the publication, and no run can rest on one.
    expect((await workspace.evidence()).filter(({ scope }) => scope === "full")).toHaveLength(4);
    expect(await workspace.admission()).toEqual(["not_checked", "not_checked"]);
    expect(await workspace.accepted()).toEqual([]);
    expect(await refusals(assuming(callerId, mailId))).toMatchObject({ state: "accepted" });
    await workspace.admitted();
  });

  it("goes by what the publication assumed, also where nobody was asked to accept it again", async () => {
    const workspace = await recheckWorkspace(url(), opening, assuming);
    const { callerId, aloneId, mailId, reads } = workspace;
    const check = assuming(callerId, mailId);
    await workspace.edit({ op: "editTask", taskId: aloneId, source: "export default () => 2;\n" });
    await workspace.makeLive({}, check);
    raiseAbis(later);
    await setMail(workspace, { address: "https://other.example.test/" });
    expect(await recheckLive(workspace.recheckingOn(check), staying())).toEqual({
      state: "refused",
      refusals: [{ code: "unacknowledged_edge", taskId: callerId }],
    });
    await setMail(workspace);
    expect(await recheckLive(workspace.recheckingOn(check), staying())).toMatchObject({ state: "accepted" });
    await workspace.admitted();

    const [first, last] = (await workspace.reviews()).map(review => ({
      accepted: review.acknowledged,
      required: (JSON.parse(String(review.basis)) as { basis: { required: string[] } }).basis.required,
      ...{ snapshotId: String(review.snapshot_id), validationId: String(review.validation_id) },
    }));
    expect(first).toMatchObject({ accepted: [expect.any(String)], required: first?.accepted });
    expect(last).toMatchObject({ accepted: [], required: [] });
    const { snapshotId = "", validationId = "" } = last ?? {};
    const evidence = await readEvidence(reads, validationId, { snapshotId, scope: { kind: "review" } });
    expect(evidence?.outstanding).toMatchObject([{ taskId: callerId, connection: mailId, tool: "send" }]);
  });

  it("is of the publication also after the settings changed, and gives nothing that they forbid", async () => {
    const workspace = await recheckWorkspace(url(), opening, assuming);
    const { callerId, mailId, first } = workspace;
    await setMail(workspace, { tools: ["send", "read"] });
    raiseAbis(later);
    const outcome = await recheckLive(workspace.recheckingOn(assuming(callerId, mailId)), staying());
    expect(await workspace.accepted()).toEqual([
      { publicationId: first.activationId, validationId: validationOf(outcome) },
    ]);
    await workspace.admitted();
    await setMail(workspace, { tools: [] });
    expect(await workspace.admission()).toEqual(["no_grant"]);
    await workspace.admitted(workspace.aloneId);
  });
});
