import { randomUUID } from "node:crypto";

import { expect, it, vi } from "vitest";

import { requestStart } from "../../../dist/saved/start/request.js";
import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import type { StartCommand } from "../../../src/saved/start/command/accept.js";
import type { StartOutcome } from "../../../src/saved/start/outcome.js";
import type { Requesting } from "../../../src/saved/start/request.js";
import { decisions, replace, thrownBy } from "../../support/durable/decisions.js";
import { principal as actor } from "../../support/durable/saves.js";
import { fakeKey } from "../../support/fake-key.js";
import { startingWorkspace, type StartingWorkspace } from "../../support/saved/starting.js";
import { withPostgres } from "../../support/store/database.js";

const keptTables = [
  "quasit_run_admission",
  "quasit_workflow_occupancy",
  "quasit_command_receipt",
  "dbos.workflow_status",
  "dbos.workflow_input",
];

/** Every row that a start can write, as another session sees it. */
async function kept({ pool }: StartingWorkspace) {
  const rows = keptTables.map(table => `SELECT '${table}' AS "table", stored::text AS row FROM ${table} AS stored`);
  return (await pool.query(`${rows.join(" UNION ALL ")} ORDER BY 1, 2`)).rows as { table: string; row: string }[];
}

function completed(outcome: StartOutcome) {
  expect(outcome).toMatchObject({ state: "completed" });
  return outcome as Extract<StartOutcome, { state: "completed" }>;
}

/** Calls `before` once the request was judged for the time of this number, and before anything is written. */
function onceJudged(requesting: Requesting, time: number, before: () => unknown): Requesting {
  let judged = 0;
  return {
    ...requesting,
    mayStart: async (...asked) => {
      judged += 1;
      if (judged === time) {
        await before();
      }
      return requesting.mayStart(...asked);
    },
  };
}

/** The write of this number fails, whether it is a statement or queues the run. */
const failingAt = (requesting: Requesting, failing: number, failure: Error): Requesting => {
  let written = 0;
  const write = () => {
    written += 1;
    if (written === failing) {
      throw failure;
    }
  };
  return {
    ...requesting,
    transact: work =>
      requesting.transact(({ db, enqueue }) =>
        work({
          db: {
            query: async (text, values) => {
              const answer = await db.query(text, values);
              if (/^(INSERT|UPDATE)/.test(text)) {
                write();
              }
              return answer;
            },
          },
          enqueue: async (...queued) => {
            await enqueue(...queued);
            write();
          },
        }),
      ),
  };
};

withPostgres("a request to start a run", (url, databaseName) => {
  const opening = decisions(url, databaseName);
  const workspaceOf = () => startingWorkspace(url(), opening);

  /** Send the command, and have `commit` stand in for the COMMIT that queues its run. */
  async function losing(workspace: StartingWorkspace, commit: Parameters<typeof replace>[2]) {
    const command = await workspace.command({ kind: "automation", automationId: workspace.automationId });
    const losingIt = onceJudged(workspace.requesting, 2, () => {
      replace(workspace.session, "COMMIT", commit);
    });
    expect(await thrownBy(requestStart(losingIt, command))).toMatchObject({
      thrown: expect.any(UnknownCommitError) as Error,
    });
    await workspace.stores.lost;
    return command;
  }

  const onNext = async (workspace: StartingWorkspace) => workspace.requestingOn((await workspace.takeOver()).stores);

  it("starts one run, however often it is sent and whatever changes after it", async () => {
    const workspace = await workspaceOf();
    const { installing, requesting, automationId } = workspace;
    const command = await workspace.command({ kind: "automation", automationId });
    let first: StartOutcome | undefined;
    const startTwice = async () => {
      const both = await Promise.all([requestStart(requesting, command), requestStart(requesting, command)]);
      const [one, other] = both.map(completed);
      expect(other).toEqual(one);
      expect(await workspace.runs()).toMatchObject([{ id: one?.result.runId, actor, automationId, phase: "queued" }]);
      first = one;
      await installing({ op: "removeAutomation", automationId });
    };
    /** It finds nothing of the request, and its run is then prepared with what is live after those two. */
    const overtaken: Requesting = {
      ...requesting,
      transact: async work => {
        const found = await requesting.transact(work);
        await (first ?? startTwice());
        return found;
      },
    };
    expect(completed(await requestStart(overtaken, command))).toEqual(first);
    expect(await requestStart(requesting, command)).toEqual(first);
    const anew = await workspace.command({ kind: "automation", automationId });
    expect(await requestStart(requesting, anew)).toMatchObject({
      ...{ state: "rejected", refusals: [{ code: "unknown_automation", id: automationId }] },
    });
    expect(await workspace.runs()).toHaveLength(1);
  });

  it("is found whole by the next owner when only the answer was lost", async () => {
    const workspace = await workspaceOf();
    const { stream } = workspace.session.connection;
    const command = await losing(workspace, async query => {
      stream.pause();
      void query("COMMIT").catch(() => undefined);
      await vi.waitFor(async () => {
        expect(await workspace.runs()).toHaveLength(1);
      }, 10_000);
      throw new Error("Query read timeout");
    });
    const before = await kept(workspace);
    const found = completed(await requestStart(await onNext(workspace), command));
    expect(await workspace.runs()).toMatchObject([{ id: found.result.runId, status: "ENQUEUED", phase: "queued" }]);
    expect(await kept(workspace)).toEqual(before);
  });

  it("is carried out once by the next owner when its commit never reached the database", async () => {
    const workspace = await workspaceOf();
    const before = await kept(workspace);
    const command = await losing(workspace, () => Promise.reject(new Error("Query read timeout")));
    const requesting = await onNext(workspace);
    expect(await kept(workspace)).toEqual(before);
    const started = completed(await requestStart(requesting, command));
    expect(await requestStart(requesting, command)).toEqual(started);
    expect(await workspace.runs()).toMatchObject([{ id: started.result.runId, phase: "queued" }]);
  });

  it("shows nothing until it is there, and leaves nothing when any of its writes fails", async () => {
    const workspace = await workspaceOf();
    const { requesting, session, automationId } = workspace;
    const command = await workspace.command({ kind: "automation", automationId });
    const before = await kept(workspace);
    const failure = new Error("The write failed");
    // The admission, the occupancy, the run, the receipt and its result.
    const writes = 5;
    for (let failing = 1; failing <= writes; failing += 1) {
      const thrown = await thrownBy(requestStart(failingAt(requesting, failing, failure), command));
      expect(await kept(workspace), String(failing)).toEqual(before);
      expect(thrown, String(failing)).toMatchObject({ thrown: expect.any(Error) as Error });
    }
    const atCommit = Promise.withResolvers<undefined>();
    const held = Promise.withResolvers<undefined>();
    const holding = onceJudged(requesting, 2, () => {
      replace(session, "COMMIT", async query => {
        atCommit.resolve(undefined);
        await held.promise;
        return query("COMMIT");
      });
    });
    const started = requestStart(holding, command);
    await atCommit.promise;
    expect(await kept(workspace)).toEqual(before);
    held.resolve(undefined);
    completed(await started);
    const earlier = new Set(before.map(({ row }) => row));
    const added = (await kept(workspace)).filter(({ row }) => !earlier.has(row));
    expect(added.map(({ table }) => table)).toEqual(keptTables.toSorted());
  });

  it("prepares the run again when what it was prepared for has changed, and not without end", async () => {
    const workspace = await workspaceOf();
    const { requesting, setAutomation, automationId } = workspace;
    const command = () => workspace.command({ kind: "automation", automationId });
    let changes = 0;
    /** A change that is committed after each of the first preparations. */
    const changing = (most: number): Requesting => ({
      ...requesting,
      transact: async work => {
        changes += 1;
        // The first transaction comes before the first preparation.
        if (changes > 1 && changes <= most + 1) {
          await setAutomation({ input: { tone: randomUUID() } });
        }
        return requesting.transact(work);
      },
    });
    const refused = await requestStart(changing(3), await command());
    expect(refused).toMatchObject({ state: "unavailable", reason: "changed" });
    expect(await workspace.runs()).toEqual([]);
    changes = 0;
    completed(await requestStart(changing(2), await command()));
    expect(changes).toBe(4);
  });

  it("is refused to another sender, key, body or epoch, and while its automation is occupied", async () => {
    const workspace = await workspaceOf();
    const { pool, requesting, taskOf, automationId } = workspace;
    const command = await workspace.command({ kind: "automation", automationId });
    const { request, receipt } = command;
    const altered = (changed: object, asked: object = {}): StartCommand => ({
      ...{ receipt: { ...receipt, ...changed }, request: { ...request, ...asked } },
    });
    const intended = { ...receipt, intent: Uint8Array.from(receipt.intent) };
    const sent = requestStart(requesting, altered(intended));
    intended.intent.fill(0);
    const first = completed(await sent);
    expect(await requestStart(requesting, command)).toEqual(first);
    const before = await kept(workspace);
    const intent = Buffer.from("another");
    const other = { ...requesting, receiptKey: fakeKey(8) };
    const asked = [
      [requesting, altered({ intent }), "conflict"],
      [other, command, "conflict"],
      [requesting, altered({ principal: "other@example.test" }), "unauthorized"],
      [requesting, altered({}, { installationId: "another" }), "installation"],
      [requesting, altered({}, { restoreEpoch: "1" }), "restoreEpoch"],
    ] as const;
    for (const [by, sent, reason] of asked) {
      expect(await requestStart(by, sent), reason).toMatchObject({ state: "refused", reason });
    }
    const second = await workspace.command({ kind: "automation", automationId });
    expect(await requestStart(requesting, second)).toMatchObject({ state: "unavailable", reason: "busy" });
    expect(await kept(workspace)).toEqual(before);
    await pool.query("DELETE FROM quasit_workflow_occupancy");
    // The same request again, which was refused by what occupied the automation and not by what it says.
    expect(completed(await requestStart(requesting, second)).result).not.toEqual(first.result);
    completed(
      await requestStart(requesting, await workspace.command({ kind: "task", taskId: taskOf("greet"), input: {} })),
    );
    expect(await workspace.runs()).toHaveLength(3);
  });
});
