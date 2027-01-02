import { expect, it } from "vitest";

import { MissingRecords } from "../../../../src/store/saved/draft/contents.js";
import { lockHeads } from "../../../../src/store/saved/draft/heads.js";
import { readMembers } from "../../../../src/store/saved/draft/members.js";
import { membershipDigest } from "../../../../src/saved/save/membership.js";
import { caseAt, taskAt } from "../../../support/saved/saving.js";
import { withPostgres } from "../../../support/store/database.js";

import { draftTables, storeSnapshot } from "./fixture.js";

const given = {
  tasks: [
    { id: "t1", name: "greet", source: "\r\n// $&\n" },
    { id: "t2", name: "shout" },
  ],
  cases: [
    { id: "c1", taskId: "t1", name: "signed zero", inputText: '{ "10": -0, "2": 1 }' },
    { id: "c2", taskId: "t2", name: "other" },
  ],
};

withPostgres("the draft that is read for an edit", url => {
  /** The draft of `given`, over a Live whose set is empty. */
  async function draftOfGiven() {
    const { session, observer, installation } = await draftTables(url());
    const stored = await storeSnapshot(session, "d1", given);
    const live = { draftId: "d1", liveId: installation.live.activationId };
    const digest = membershipDigest({ tasks: [], cases: [] });
    await session.query("UPDATE quasit_snapshot SET membership_digest = $1 WHERE id <> 'd1'", [digest]);
    return { session, observer, stored, live };
  }

  it("has every member of both sets, and the bytes of the versions that are listed and there", async () => {
    const { observer, stored, live } = await draftOfGiven();
    const listed = [taskAt("t1"), caseAt("c1"), taskAt("t2", "older"), caseAt("nowhere")];
    const read = await readMembers(observer, live, listed);
    const byId = (one: { id: string }, other: { id: string }) => one.id.localeCompare(other.id);
    expect(read.draft.tasks.toSorted(byId)).toEqual(stored.draft.tasks);
    expect(read.draft.cases.toSorted(byId)).toEqual(stored.draft.cases);
    expect(read.live).toEqual({ tasks: [], cases: [] });
    expect([...read.authored.keys()].sort()).toEqual(["c1-v1", "t1-v1"]);
    for (const [version, bytes] of read.authored) {
      expect(Buffer.compare(bytes, stored.authored.get(version) ?? Buffer.of())).toBe(0);
    }
  });

  it.each([
    ["the snapshot", "DELETE FROM quasit_snapshot WHERE id = 'd1'"],
    ["a task", "DELETE FROM quasit_snapshot_task WHERE task_id = 't2'"],
    ["a case", "DELETE FROM quasit_snapshot_case WHERE case_id = 'c2'"],
  ])("is never read without %s that is gone", async (_, removal) => {
    const { session, observer, live } = await draftOfGiven();
    await session.query(removal);
    await expect(readMembers(observer, live, [])).rejects.toBeInstanceOf(MissingRecords);
  });

  it("is selected by the heads as the last commit left them", async () => {
    const { session, observer, installation } = await draftTables(url());
    await observer.query("BEGIN; UPDATE quasit_workspace SET draft_seq = 9007199254740993");
    await session.query("BEGIN");
    const locking = lockHeads(session);
    const [backend] = (await observer.query("SELECT pg_backend_pid() AS own")).rows as { own: number }[];
    const waits = "SELECT FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))";
    await expect.poll(async () => (await observer.query(waits, [backend?.own])).rowCount, { timeout: 4_000 }).toBe(1);
    await observer.query("COMMIT");
    expect(await locking).toEqual({
      installationId: installation.installationId,
      restoreEpoch: "0",
      draftId: installation.draftSnapshotId,
      liveId: installation.live.activationId,
      draftSeq: 9_007_199_254_740_993n,
      codeSeq: 0n,
      labelSeq: 0n,
      visibleSeq: 0n,
      ownerGeneration: 0n,
    });
    await session.query("COMMIT");
  });
});
