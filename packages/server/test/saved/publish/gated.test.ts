import { expect, it, vi } from "vitest";

import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import { operate } from "../../../dist/saved/activate/operate.js";
import { publish } from "../../../dist/saved/publish/gated.js";
import { acknowledge } from "../../../src/saved/review/acknowledge.js";
import { openReview } from "../../../src/saved/review/open.js";
import type { ChangeOutcome } from "../../../src/saved/install/gates.js";
import type { PublicationOutcome } from "../../../src/saved/publish/select.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { postgresSecretStore } from "../../../src/store/secrets/store.js";
import { decisions, type Query, replace, thrownBy } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { collected } from "../../support/saved/checking.js";
import { installOn } from "../../support/saved/installed.js";
import { completed, mail, token, watching } from "../../support/saved/operations.js";
import { published, type PublishingWorkspace, publishingWorkspace } from "../../support/saved/publishing.js";
import { opened } from "../../support/saved/reviewing.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const isWrite = (statement: string) => /^(INSERT|UPDATE|DELETE)/.test(statement);
const storesActivation = (statement: string) => statement.startsWith("INSERT INTO quasit_activation");
const locksAutomations = (statement: string) => statement.startsWith("SELECT workflow_id, action_generation");

/** What an activation of other code may write. */
const written = ["quasit_activation", "quasit_command_receipt", "quasit_workflow_guard", "quasit_workspace"];

type Rows = Awaited<ReturnType<PublishingWorkspace["rows"]>>;

/** The rows that are only in `after`, and the tables that have them or lost some. */
function changesOf(before: Rows, after: Rows) {
  const missingIn = (rows: Rows) => {
    const known = new Set(rows.map(({ table, row }) => table + row));
    return ({ table, row }: Rows[number]) => !known.has(table + row);
  };
  const added = after.filter(missingIn(before));
  const removed = before.filter(missingIn(after));
  return { added, tables: [...new Set([...added, ...removed].map(({ table }) => table))].sort() };
}

withPostgres("making reviewed code live", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  const commandOf = ({ publicationCommand }: PublishingWorkspace, reviewId: string) =>
    publicationCommand({ reviewId, message: "as discussed" });

  const activation = async ({ rowsOf }: PublishingWorkspace) =>
    (
      await rowsOf(`SELECT live.*, before.id AS before FROM quasit_activation AS live
        JOIN quasit_workspace AS head ON head.live_activation = live.id
        JOIN quasit_activation AS before ON before.seq = live.predecessor`)
    )[0];

  const guards = ({ rowsOf }: PublishingWorkspace) =>
    rowsOf(`SELECT workflow_id AS id, action_generation AS action, timer_generation AS timer
      FROM quasit_workflow_guard ORDER BY action_generation DESC`);

  it("publishes what was reviewed beside later and broken saves, and moves only what it changes", async () => {
    const workspace = await publishingWorkspace(url(), opening);
    const { publishing, gate, others, movedId, otherId, readyIn } = workspace;
    const review = await workspace.reviewEdit();
    const second = await workspace.saved(createTask("broken", "broken"));
    const third = await workspace.saved({ op: "editTask", taskId: otherId, source: "broken" });
    expect(await collected(workspace, second.draftId)).toBe(true);
    expect(await collected(workspace, review.snapshotId)).toBe(false);
    const before = await workspace.rows();
    const visibleSeq = async () =>
      (await workspace.rowsOf("SELECT visible_seq::int AS seq FROM quasit_workspace"))[0]?.seq;
    const visibleBefore = Number(await visibleSeq());

    const close = vi.spyOn(publishing.gates, "close");
    const readyAtCommit: string[][] = [];
    const observed = watching(publishing, async statement => {
      if (locksAutomations(statement)) {
        // The review expires once it was found not to have.
        await workspace.setClock(3_600_000);
      }
      if (storesActivation(statement)) {
        readyAtCommit.push(readyIn());
      }
    });
    // The window of the command closes after the review.
    await workspace.setClock(1_000);
    const { result, heads } = published(await publish(observed, await commandOf(workspace, review.reviewId)));
    expect(result.activatedAt).toBeLessThan(review.expiresAt);
    expect(await visibleSeq()).toBe(visibleBefore + 1);
    expect(close).toHaveBeenCalledExactlyOnceWith(expect.any(Number), new Map([[gate, "present"]]));
    expect(readyAtCommit).toEqual([others]);
    await workspace.allOpen();

    expect(heads).toMatchObject({
      draftId: third.draftId,
      liveId: result.activationId,
      codeSeq: BigInt(result.codeSeq),
    });
    const [stored] = await workspace.reviews();
    expect(await activation(workspace)).toMatchObject({
      ...{ id: result.activationId, seq: result.activation, cause: "publication", actor: "ann" },
      ...{ before: review.liveId, snapshot_id: review.snapshotId, settings_id: review.settingsId },
      ...{ validation_id: stored?.validation_id, review_id: review.reviewId, message: "as discussed" },
      activated_at: result.activatedAt,
    });
    const { added, tables } = changesOf(before, await workspace.rows());
    expect(tables).toEqual(written);
    expect(added).toHaveLength(written.length);
    expect(await guards(workspace)).toMatchObject([
      { id: movedId, action: "2", timer: "1" },
      { action: "1", timer: "1" },
    ]);
  });

  it("brings back the code of an earlier activation, and nothing else of that time", async () => {
    const workspace = await publishingWorkspace(url(), opening);
    const { publishing } = workspace;
    const review = await workspace.reviewEdit();
    published(await publish(publishing, await commandOf(workspace, review.reviewId)));
    completed(
      await workspace.change([
        { ...token, value: "second value" },
        { ...mail, name: "another" },
      ]),
    );
    await workspace.saved({ op: "editTask", taskId: workspace.editedId, source: "broken" });
    const [earlier] = await workspace.rowsOf(
      `SELECT snapshot_id, settings_id FROM quasit_activation WHERE id = '${review.liveId}'`,
    );
    const { review: back } = await workspace.finished({ operation: "rollback", targetId: review.liveId });
    expect(back).toMatchObject({ snapshotId: earlier?.snapshot_id, draftSeq: null, targetId: review.liveId });
    await workspace.saved({ op: "editTask", taskId: workspace.editedId, source: "broken again" });
    const before = await workspace.rows();

    const close = vi.spyOn(publishing.gates, "close");
    const backTo = async (targetId: string) =>
      publish(
        publishing,
        await workspace.publicationCommand({ operation: "rollback", reviewId: back.reviewId, targetId }),
      );
    expect(await backTo(back.liveId)).toMatchObject({ state: "conflict", reason: "target" });
    const asPublication = await publish(publishing, await commandOf(workspace, back.reviewId));
    expect(asPublication).toMatchObject({ state: "conflict", reason: "operation" });
    const { result } = published(await backTo(review.liveId));
    expect(close).toHaveBeenCalledExactlyOnceWith(expect.any(Number), new Map([[workspace.gate, "present"]]));
    const live = await activation(workspace);
    expect(live).toMatchObject({ cause: "rollback", before: back.liveId, snapshot_id: earlier?.snapshot_id });
    expect(live?.settings_id).toBe(workspace.context().settings.id);
    expect(live?.settings_id).not.toBe(earlier?.settings_id);
    expect(result.codeSeq).toBe("3");
    expect(changesOf(before, await workspace.rows()).tables).toEqual(written);
    expect((await guards(workspace))[0]).toEqual({ id: workspace.movedId, action: "3", timer: "1" });
  });

  it("moves nothing until all of it is there, whichever write fails", async () => {
    const workspace = await publishingWorkspace(url(), opening);
    const { publishing, gate, others, readyIn, rows } = workspace;
    const command = await commandOf(workspace, (await workspace.reviewEdit()).reviewId);
    const before = await rows();
    const failure = new Error("The write failed");
    // The pending receipt, the activation, three counters, the heads and the result.
    for (let failing = 1; failing <= 7; failing += 1) {
      let count = 0;
      const broken = watching(publishing, statement => {
        count += Number(isWrite(statement));
        if (count === failing) {
          throw failure;
        }
      });
      await expect(publish(broken, command), String(failing)).rejects.toMatchObject({ cause: failure });
      expect(await rows(), String(failing)).toEqual(before);
      expect(readyIn(), String(failing)).toEqual([gate, ...others]);
    }

    const sent: string[] = [];
    const recording = watching(publishing, async statement => {
      if (isWrite(statement) || statement.includes("FOR UPDATE")) {
        sent.push(statement.replace(/^(\w+)[^]*?\b(quasit_\w+)[^]*/, "$1 $2"));
        expect(await rows()).toEqual(before);
      }
    });
    published(await publish(recording, command));
    expect(sent).toEqual([
      ...["SELECT quasit_workspace", "SELECT quasit_workspace"],
      ...["SELECT quasit_workflow_guard", "SELECT quasit_authority", "SELECT quasit_secret_generation"],
      ...["INSERT quasit_command_receipt", "INSERT quasit_activation"],
      ...["INSERT quasit_workflow_guard", "INSERT quasit_authority", "INSERT quasit_secret_generation"],
      ...["UPDATE quasit_workspace", "UPDATE quasit_command_receipt"],
    ]);
  });

  it("is made once though the answer of its commit is lost, and told again by the next owner", async () => {
    const workspace = await publishingWorkspace(url(), opening);
    const { publishing, gate, others, installation, readyIn, session, stores } = workspace;
    const review = await workspace.reviewEdit();
    const command = await commandOf(workspace, review.reviewId);
    const losing = watching(publishing, statement => {
      if (storesActivation(statement)) {
        replace(session, "COMMIT", async (query: Query) => {
          await query("COMMIT");
          throw new Error("Query read timeout");
        });
      }
    });
    expect(await thrownBy(publish(losing, command))).toEqual({ thrown: expect.any(UnknownCommitError) as Error });
    await installation.retry();
    expect(readyIn()).toEqual(others);
    await stores.lost;

    const { saving } = await workspace.restart();
    const next = await installOn(saving);
    expect(readyIn(next)).toEqual([gate, ...others]);
    const live = await activation(workspace);
    await workspace.setClock(3_600_000);
    const before = await workspace.rows();
    const owning = { ...publishing, decide: saving.decide, gates: next.gates };
    const { result, heads } = published(await publish(owning, command));
    expect(result).toMatchObject({ activationId: live?.id, reviewId: review.reviewId, snapshotId: review.snapshotId });
    expect(heads).toMatchObject({ liveId: live?.id });
    expect(await workspace.rows()).toEqual(before);
    expect(readyIn(next)).toEqual([gate, ...others]);

    workspace.publishers.delete("ann");
    expect(await publish(owning, command)).toMatchObject({ state: "refused", reason: "unauthorized" });
  });

  it("is told what another copy of it did, though the context and its own bytes are others by then", async () => {
    const workspace = await publishingWorkspace(url(), opening);
    const { publishing } = workspace;
    const command = await commandOf(workspace, (await workspace.reviewEdit()).reviewId);
    const { intent, preconditions } = command.receipt;
    const own = { intent: Uint8Array.from(intent), preconditions: Uint8Array.from(preconditions) };
    const copy = { ...command, receipt: { ...command.receipt, ...own } };
    let first: PublicationOutcome | undefined;
    // The first decision asks for the context, and then the judgement does.
    vi.spyOn(workspace.rules, "contextOf")
      .mockImplementationOnce(() => Promise.resolve(workspace.context()))
      .mockImplementationOnce(async () => {
        first = published(await publish(publishing, command));
        own.intent.fill(0);
        own.preconditions.fill(0);
        workspace.setContext({ generations: { ...workspace.context().generations, credentials: "2" } });
        return workspace.context();
      });
    const second = published(await publish(publishing, copy));
    expect(second).toEqual(first);
  });

  it("leaves a review that says by which activation it was used, also once its time is over", async () => {
    const workspace = await publishingWorkspace(url(), opening);
    const { publishing, reviewing } = workspace;
    await workspace.saved({ op: "editTask", taskId: workspace.editedId, source: "export default () => 2;\n" });
    const opensIt = await workspace.reviewCommand();
    const { reviewId } = opened(await openReview(reviewing, opensIt));
    await workspace.examine(reviewId);
    expect(await openReview(reviewing, opensIt)).toMatchObject({ isOpen: true, activationId: null });
    const close = vi.spyOn(publishing.gates, "close");
    const command = await commandOf(workspace, reviewId);
    let activationId = "";
    const reads: Queryable = reviewing.reads;
    const query = reads.query.bind(reads);
    // Between its first read, of the review, and all others.
    vi.spyOn(reads, "query").mockImplementationOnce(async (...sent) => {
      const review = await query(...sent);
      ({ activationId } = published(await publish(publishing, command)).result);
      return review;
    });
    const overtaken = await workspace.examine(reviewId);
    expect(await publish(publishing, command)).toMatchObject({ state: "completed", result: { activationId } });
    const used = { state: "activated", activationId };
    expect(overtaken).toEqual(used);
    // Something is live after it, so that it is not told by what is live.
    completed(await workspace.change([{ ...token, value: "second value" }]));

    for (const ms of [1_000, 3_600_000]) {
      await workspace.setClock(ms);
      expect(await workspace.examine(reviewId)).toEqual(used);
      expect(await acknowledge(reviewing, { reviewId, actor: "ann" }, ["unknown"])).toEqual(used);
      expect(await openReview(reviewing, opensIt)).toMatchObject({ isOpen: false, activationId });
      const again = await publish(publishing, await commandOf(workspace, reviewId));
      expect(again).toMatchObject({ state: "conflict", reason: "live" });
    }
    const missing = { state: "refused", reason: "not_found" };
    expect(await workspace.examine(reviewId, { actor: "ben" })).toEqual(missing);
    const byOther = await workspace.publicationCommand({ reviewId }, "ben");
    expect(await publish(publishing, byOther)).toMatchObject(missing);
    // Of the one that made it live, and of none that was settled or refused.
    expect(close).toHaveBeenCalledTimes(1);
  });

  it.each(["committed", "rolledBack"] as const)(
    "opens nothing that was closed again meanwhile, until the newer change is %s",
    async outcome => {
      const workspace = await publishingWorkspace(url(), opening);
      const { publishing, gate, others, installation, readyIn } = workspace;
      const command = await commandOf(workspace, (await workspace.reviewEdit()).reviewId);
      let newer: ChangeOutcome | undefined;
      const overtaken = watching(publishing, statement => {
        if (storesActivation(statement)) {
          newer = installation.gates.close(Number.MAX_SAFE_INTEGER, new Map([[gate, "present"]]));
        }
      });
      published(await publish(overtaken, command));
      await installation.retry();
      expect(readyIn()).toEqual(others);
      newer?.[outcome]();
      await workspace.allOpen();
    },
  );

  type Started = (
    deciding: <Side extends Pick<PublishingWorkspace["publishing"], "decide">>(side: Side) => Side,
  ) => Promise<{ readonly state: string }>;

  /** What is to be done, ready to be started on decisions that the test holds up. */
  const sides: Record<string, (workspace: PublishingWorkspace, reviewId: string) => Promise<Started>> = {
    publication: async (workspace, reviewId) => {
      const command = await commandOf(workspace, reviewId);
      return deciding => publish(deciding(workspace.publishing), command);
    },
    "removal of the automation": async workspace => {
      const changes = [{ op: "removeAutomation", automationId: workspace.movedId }];
      const command = await workspace.command({ changes });
      return deciding => operate(deciding(workspace.operatingLive), command);
    },
    "secret that is stored by itself": workspace =>
      Promise.resolve(async () => {
        await postgresSecretStore(workspace.pool).set("another", "sealed");
        return { state: "completed" };
      }),
  };

  it.for([
    { one: "publication", other: "publication", before: "closing", reason: "live", isOpen: true },
    { one: "publication", other: "removal of the automation", before: "closing", reason: "live", isOpen: false },
    { one: "publication", other: "removal of the automation", before: "commit", reason: "live", isOpen: false },
    { one: "removal of the automation", other: "publication", before: "closing", reason: "live", isOpen: true },
    { one: "publication", other: "secret that is stored by itself", before: "commit", reason: "context", isOpen: true },
  ])("lets a $other win over a $one before its $before", async ({ one, other, before, reason, isOpen }) => {
    const workspace = await publishingWorkspace(url(), opening);
    const { gate, others, readyIn } = workspace;
    const first = await workspace.reviewEdit();
    const second = (await workspace.finished()).review;
    const losing = await sides[one]?.(workspace, first.reviewId);
    const winning = await sides[other]?.(workspace, second.reviewId);
    let won: Rows = [];
    const win = async () => {
      expect(await winning?.(same => same)).toMatchObject({ state: "completed" });
      won = await workspace.rows();
    };
    let count = 0;
    const loser = await losing?.(side => ({
      ...side,
      // The first decision selects, then the gates are closed, and the second one commits.
      decide: async work => {
        count += 1;
        if (count === 2 && before === "commit") {
          await win();
        }
        const decided = await side.decide(work);
        if (count === 1 && before === "closing") {
          await win();
        }
        return decided;
      },
    }));
    expect(loser).toMatchObject({ state: "conflict", [one === "publication" ? "reason" : "precondition"]: reason });
    expect(await workspace.rows()).toEqual(won);
    await workspace.installation.retry();
    expect(readyIn()).toEqual(isOpen ? [gate, ...others] : others);
  });
});
