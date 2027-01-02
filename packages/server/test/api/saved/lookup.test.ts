import { expect, it } from "vitest";

import {
  activateReview,
  changeSettings,
  dismissNotice,
  examineReview,
  lookupReceipt,
  openReview,
  readLiveSettings,
  readWorkspace,
  requestRun,
  saveDraft,
} from "@quasit/api/internal";

import { storeFailure } from "../../../src/store/notices/events.js";
import { finishCommand, startCommand } from "../../../src/store/saved/receipts/store.js";
import { decisions } from "../../support/durable/decisions.js";
import { createTask, principal } from "../../support/durable/saves.js";
import { apiOfStarts, refusalOf } from "../../support/saved/api.js";
import { taskIdOf } from "../../support/saved/by-name.js";
import { key } from "../../support/saved/saving.js";
import { withPostgres } from "../../support/store/database.js";

withPostgres("the lookup of a command", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** An installation with a save and a start that were both carried out, and how each was answered. */
  async function withCommands() {
    const workspace = await apiOfStarts(url(), opening);
    const { via, stamp, automationId } = workspace;
    const { draftSeq, codeSeq } = (await readWorkspace({ via })).heads;
    const started = await requestRun({ ...(await stamp()), start: { kind: "automation", automationId } }, { via });
    const saved = await saveDraft(
      {
        ...{ ...(await stamp()), draftSeq, codeSeq, versions: [] },
        edits: [
          {
            ...createTask("another", "export default () => ({});\n"),
            op: "createTask",
            taskId: taskIdOf("another"),
            tools: [],
          },
        ],
      },
      { via },
    );
    return { ...workspace, started, saved };
  }

  it("answers as the command itself was, also once something newer is live", async () => {
    const { via, started, saved, runs, installing, automationId } = await withCommands();
    expect(await lookupReceipt({ requestId: saved.requestId }, { via })).toEqual(saved);
    expect(await lookupReceipt({ requestId: started.requestId }, { via })).toEqual({ ...started, heads: saved.heads });
    await installing({ op: "removeAutomation", automationId });
    const { heads } = await readWorkspace({ via });
    expect(heads.liveId).not.toBe(saved.heads.liveId);
    for (const answer of [started, saved]) {
      expect(await lookupReceipt({ requestId: answer.requestId }, { via })).toEqual({ ...answer, heads });
    }
    expect(await runs()).toHaveLength(1);
  });

  it("tells nothing of a command to somebody else, in another epoch or without the right to its operation", async () => {
    const { viaOf, services, started, saved, pool } = await withCommands();
    const never = () => Promise.resolve(false);
    const onlySaves = { mayStart: never };
    const onlyStarts = { saving: { ...services.saving, maySave: never } };
    const refused = async (requestId: string, others = {}, who = principal) =>
      refusalOf(lookupReceipt({ requestId }, { via: await viaOf(others, who) }));
    expect(await refused(saved.requestId, onlyStarts)).toEqual({ status: 403, code: "forbidden" });
    expect(await refused(started.requestId, onlySaves)).toEqual({ status: 403, code: "forbidden" });
    const unknown = { status: 400, code: "invalid", reason: "malformed", pointer: "/requestId" };
    expect(await refused("made.up")).toEqual(unknown);
    expect(await refused(saved.requestId, {}, "another@example.test")).toEqual(unknown);
    await pool.query("UPDATE quasit_workspace SET restore_epoch = restore_epoch + 1");
    expect(await refused(saved.requestId)).toEqual(unknown);
  });

  it("tells of each other command as the command was answered, to whoever may still send it", async () => {
    const { via, viaOf, services, stamp, stores, automationId } = await withCommands();
    const never = () => Promise.resolve(false);
    const unpublishing = { reviewing: { ...services.reviewing, mayPublish: never } };
    const review = { operation: "publication" as const, requestId: (await stamp()).requestId, caseIds: [] };
    const open = () => openReview(review, { via });
    const publish = async () => {
      const opened = await open();
      const reviewId = opened.state === "completed" ? opened.result.reviewId : "";
      await examineReview(reviewId, {}, { via });
      const { requestId } = await stamp();
      return activateReview({ operation: "publication", requestId, reviewId, message: "" }, { via });
    };
    const change = async () => {
      const { heads, ownerGeneration } = await readLiveSettings({ via });
      const seen = { ...(await stamp()), ownerGeneration, liveId: heads.liveId };
      const changes = [{ op: "switchAutomation" as const, automationId, enabled: false }];
      return changeSettings({ ...seen, intent: "restrict", changes }, { via });
    };
    await stores.decide(({ db }) => storeFailure(db, { kind: "connection", id: "c1", name: "mail" }, "internal"));
    const failure = { kind: "connection" as const, subject: "c1", episode: "1" };
    const dismissal = { requestId: (await stamp()).requestId, failure, reason: "known" };
    const dismiss = () => dismissNotice(dismissal, { via });
    const unoperating = { operating: { ...services.operating, mayOperate: never } };
    for (const [send, without] of [
      [open, unpublishing],
      [publish, unpublishing],
      [change, unoperating],
      [dismiss, unoperating],
      [dismiss, { mayRead: never }],
    ] as const) {
      const answered = await send();
      expect(answered.state).toBe("completed");
      const { requestId } = answered;
      expect(await lookupReceipt({ requestId }, { via })).toEqual(answered);
      const refused = await refusalOf(lookupReceipt({ requestId }, { via: await viaOf(without) }));
      expect(refused).toEqual({ status: 403, code: "forbidden" });
    }
    const used = await lookupReceipt({ requestId: review.requestId }, { via });
    expect(used).toMatchObject({ isOpen: false, activationId: expect.any(String) as string });
    expect(used).toEqual(await open());
  });

  it("tells what is live with the publication that made it so, also one that commits meanwhile", async () => {
    const { via, viaOf, services, stamp } = await withCommands();
    const review = { operation: "publication" as const, requestId: (await stamp()).requestId, caseIds: [] };
    const opened = await openReview(review, { via });
    const reviewId = opened.state === "completed" ? opened.result.reviewId : "";
    await examineReview(reviewId, {}, { via });
    const { requestId } = await stamp();
    const { saving } = services;
    const query = async (...asked: Parameters<typeof saving.reads.query>) => {
      if (asked[0].includes("FROM quasit_review")) {
        await activateReview({ operation: "publication", requestId, reviewId, message: "" }, { via });
      }
      return saving.reads.query(...asked);
    };
    const overtaken = await viaOf({ saving: { ...saving, reads: { query } } });
    const told = await lookupReceipt({ requestId: opened.requestId }, { via: overtaken });
    const { heads } = await readWorkspace({ via });
    expect(told).toMatchObject({ isOpen: false, activationId: heads.liveId, heads });
  });

  it("says what is not decided, and guesses at no result of an operation that it does not know", async () => {
    const { via, stamp, stores } = await apiOfStarts(url(), opening);
    const recorded = async (operation: string, result?: string) => {
      const { requestId, restoreEpoch } = await stamp();
      const empty = new Uint8Array();
      const command = { requestId, restoreEpoch, principal, operation, preconditions: empty, intent: empty };
      await stores.decide(async ({ db }) => {
        await startCommand(db, key, command);
        if (result !== undefined) {
          await finishCommand(db, command, Buffer.from(result));
        }
      });
      return requestId;
    };
    const { heads } = await readWorkspace({ via });
    const requestId = await recorded("start");
    expect(await lookupReceipt({ requestId }, { via })).toEqual({ state: "pending", requestId, heads });
    const unseen = (await stamp()).requestId;
    expect(await lookupReceipt({ requestId: unseen }, { via })).toEqual({ state: "unseen", requestId: unseen });
    const other = await recorded("rename", '{"form":1,"runId":"r1"}');
    expect(await refusalOf(lookupReceipt({ requestId: other }, { via }))).toEqual({ status: 500, code: "internal" });
  });
});
