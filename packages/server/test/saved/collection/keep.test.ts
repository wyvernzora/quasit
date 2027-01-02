import { expect, it, onTestFinished, vi } from "vitest";

import { keepCollecting } from "../../../src/saved/collection/keep.js";
import { openReview } from "../../../src/saved/review/open.js";
import { keepLooking } from "../../../src/server/keep-looking.js";
import { occupancySchema } from "../../../src/store/occupancy/schema.js";
import type { LogEntry } from "../../../src/server/log-sink.js";
import { decisions, processOf } from "../../support/durable/decisions.js";
import { createTask } from "../../support/durable/saves.js";
import { type ReviewWorkspace, reviewWorkspace } from "../../support/saved/reviewing.js";
import { withPostgres } from "../../support/store/database.js";

vi.mock("../../../src/server/keep-looking.js", { spy: true });
vi.setConfig({ testTimeout: 60_000 });

const hourMs = 3_600_000;
const failure = { level: "error", msg: "saved records not collected", code: "collection_unavailable" };

/** Its sessions go through `connect`, which a test can change. */
function collectionOf({ reviewing }: ReviewWorkspace) {
  const connect = vi.fn(() => reviewing.reads.connect());
  const log = vi.fn<(entry: LogEntry) => void>();
  const open = () => {
    const collecting = keepCollecting({ connect }, log);
    onTestFinished(collecting.close);
    return collecting;
  };
  return { connect, log, open, logged: () => log.mock.calls.map(([entry]) => entry) };
}

const snapshotIds = async ({ rowsOf }: ReviewWorkspace) =>
  (await rowsOf("SELECT id FROM quasit_snapshot")).map(({ id }) => id);

withPostgres("the collection of saved records", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  async function collectedWorkspace() {
    const workspace = await reviewWorkspace(url(), opening);
    await workspace.pool.query(occupancySchema);
    return workspace;
  }

  it("goes on until nothing is left, with a save in between", async () => {
    const workspace = await collectedWorkspace();
    // Each draft leaves the one before it to nobody.
    for (const name of ["a", "b", "c", "d", "e", "f"]) {
      await workspace.edit(createTask(name));
    }
    const { connect, open, logged } = collectionOf(workspace);
    const before = await snapshotIds(workspace);
    // For the evidence, for the first snapshots, and then for more of them.
    const connecting = () => workspace.reviewing.reads.connect();
    connect.mockImplementationOnce(connecting).mockImplementationOnce(connecting);
    connect.mockImplementationOnce(async () => {
      expect((await snapshotIds(workspace)).length).toBe(before.length - 3);
      await workspace.edit(createTask("g"));
      return connecting();
    });
    open();
    const counts = { evidence: 0, snapshots: 6, receipts: 0, failures: 0, polls: 0 };
    await expect.poll(logged).toEqual([{ level: "info", msg: "saved records collected", ...counts }]);
    const kept = await workspace.rowsOf(`SELECT draft_snapshot AS id FROM quasit_workspace
      UNION SELECT snapshot_id FROM quasit_activation`);
    expect((await snapshotIds(workspace)).toSorted()).toEqual(kept.map(({ id }) => id).toSorted());
  });

  it("removes a receipt a day after its window, and refuses its command from then on", async () => {
    const workspace = await collectedWorkspace();
    await workspace.edit(createTask("reviewed"));
    const send = async (command: Awaited<ReturnType<typeof workspace.reviewCommand>>) => {
      const outcome = await openReview(workspace.reviewing, command);
      return outcome.state === "refused" ? outcome.reason : outcome.state;
    };
    const old = await workspace.reviewCommand();
    expect(await send(old)).toBe("completed");
    await workspace.setClock(24 * hourMs);
    const recent = await workspace.reviewCommand();
    expect(await send(recent)).toBe("completed");
    await workspace.setClock(26 * hourMs);
    const { open, logged } = collectionOf(workspace);
    open();
    await expect.poll(logged).toMatchObject([{ receipts: 1 }]);
    expect([await send(old), await send(recent)]).toEqual(["expired", "completed"]);
  });

  it("tries again a minute after a failure, and tells the log once until it works", async () => {
    vi.mocked(keepLooking).mockReturnValueOnce({ look: () => undefined, stop: () => Promise.resolve() });
    const { connect, open, logged } = collectionOf(await collectedWorkspace());
    open();
    const look = vi.mocked(keepLooking).mock.lastCall?.[0];
    const pauses: (number | undefined)[] = [];
    for (const isFailing of [true, true, false, true]) {
      if (isFailing) {
        connect.mockRejectedValueOnce(new Error("the address of the database"));
      }
      pauses.push(await look?.(new AbortController().signal));
    }
    expect(pauses).toEqual([60_000, 60_000, hourMs, 60_000]);
    expect(logged()).toEqual([failure, failure]);
  });

  it.each([
    { ends: "as soon as it can", isInTime: true, told: [] },
    { ends: "at its limit", isInTime: false, told: [failure] },
  ])("closes after the transaction under way, which ends $ends", async ({ isInTime, told }) => {
    const workspace = await collectedWorkspace();
    const limit = new AbortController();
    const limited = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(limit.signal);
    onTestFinished(() => {
      limited.mockRestore();
    });
    const { connect, open, logged } = collectionOf(workspace);
    const holder = String(await processOf(workspace.session));
    const waiting = `SELECT FROM pg_stat_activity WHERE ${holder} = ANY(pg_blocking_pids(pid))`;
    let isClosed = false;
    const closing = await workspace.saving.decide(async ({ db }) => {
      await db.query("SELECT FROM quasit_workspace FOR UPDATE");
      const { close } = open();
      await expect.poll(async () => (await workspace.rowsOf(waiting)).length).toBe(1);
      const closed = Promise.all([close(), close()]).then(() => (isClosed = true));
      if (!isInTime) {
        limit.abort();
        await closed;
      }
      await db.query("SELECT 1");
      expect(isClosed).toBe(!isInTime);
      return { closed };
    });
    await closing.closed;
    expect(limited).toHaveBeenCalledExactlyOnceWith(30_000);
    expect(connect).toHaveBeenCalledOnce();
    expect(logged()).toEqual(told);
  });
});
