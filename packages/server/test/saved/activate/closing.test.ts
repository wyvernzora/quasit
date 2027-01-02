import { expect, it, vi } from "vitest";

import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import { operate } from "../../../dist/saved/activate/operate.js";
import { gateIds } from "../../../src/saved/activate/decide/gates.js";
import { decisions, replace, thrownBy } from "../../support/durable/decisions.js";
import { completed, madeBy, mail, operatingWorkspace, token, watching } from "../../support/saved/operations.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const renewed = [{ ...token, value: "second value" }];
const open = { ...mail, name: "open", auth: null, tools: ["send", "read"] };
/** Switched off, and of a task that is not there. */
const nightly = {
  ...{ op: "setAutomation", name: "nightly", enabled: false, taskId: "nobody" },
  producer: { kind: "schedule", cron: "0 8 * * *" },
};
const server = { op: "setServer", captureConversation: false, maxSessions: null, failureTaskId: null } as const;
const limits = { maxDepth: 3, timeoutMs: 5 };

withPostgres("the gates of a change of the settings", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** All that there are gates for: two connections, one of which needs the secret, an automation and the server. */
  async function connected() {
    const workspace = await operatingWorkspace(url(), opening);
    const { result } = completed(await workspace.change([mail, open, nightly, { ...server, limits }, token]));
    const [mailId = "", openId = "", automationId = ""] = madeBy(result);
    const secured = gateIds.connection(mailId);
    const others = [gateIds.connection(openId), gateIds.automation(automationId), gateIds.server];
    // Whether the automation could start anything is not asked here.
    expect(await workspace.installed()).toEqual([secured, ...others]);
    const ready = () => [secured, ...others].filter(workspace.isReady);
    return { ...workspace, openId, automationId, secured, others, ready };
  }

  it("close what is affected, and nothing else, before the transaction that changes it begins", async () => {
    const { operating, command, change, session, openId, automationId, secured, others, ready, installed } =
      await connected();
    const readyAtBegin: string[][] = [];
    const query = session.query.bind(session) as (...sent: unknown[]) => unknown;
    Object.assign(session, {
      query: (...sent: unknown[]) => {
        if (sent[0] === "BEGIN") {
          readyAtBegin.push(ready());
        }
        return query(...sent);
      },
    });
    // Tools and limits are of no order.
    const same = [
      { ...open, connectionId: openId },
      { ...server, limits },
    ];
    completed(await operate(operating, await command({ changes: [...renewed, ...same] })));
    // The decision that reads what is live, and the one that changes it.
    expect(readyAtBegin).toEqual([[secured, ...others], others]);
    expect(ready()).toEqual(others);
    expect(await installed()).toEqual([secured]);
    expect(ready()).toEqual([secured, ...others]);
    const another = { ...nightly, automationId, producer: { kind: "schedule", cron: "0 9 * * *" } };
    completed(await change([another, { ...server, limits: {} }]));
    expect(ready()).toEqual([secured, gateIds.connection(openId)]);
  });

  it("stay shut for what is gone", async () => {
    const { change, openId, automationId, secured, ready, installed } = await connected();
    const gone = [
      { op: "deleteSecret", name: "token" },
      { op: "removeAutomation", automationId },
    ];
    completed(await change(gone, "restrict"));
    expect(await installed()).toEqual([]);
    expect(ready()).toEqual([gateIds.connection(openId), gateIds.server]);
    completed(await change([token]));
    expect(await installed()).toEqual([secured]);
  });

  it("open again as they were once it is known that nothing was changed", async () => {
    const { operating, command, closed, secured, others, ready } = await connected();
    const sent = await command({ changes: renewed });
    const failing = watching(operating, statement => {
      if (statement.startsWith("INSERT INTO quasit_activation")) {
        throw new Error("The write failed");
      }
    });
    await expect(operate(failing, sent)).rejects.toThrow("Database request failed");
    expect(closed).toHaveLength(2);
    expect(ready()).toEqual([secured, ...others]);
    // Nothing was prepared for what is refused before it is decided on.
    expect(await operate(operating, await command({ changes: [mail] }))).toMatchObject({ state: "rejected" });
    expect(closed).toHaveLength(2);
  });

  it("stay shut while nobody knows whether it was changed, which the next owner then tells", async () => {
    const { operating, command, session, stores, pool, others, ready, rows, ...workspace } = await connected();
    const sent = await command({ changes: renewed });
    const { stream } = session.connection;
    const count = async () => (await pool.query("SELECT FROM quasit_activation")).rowCount;
    let decisionsSeen = 0;
    const losing = { ...operating };
    losing.decide = work => {
      decisionsSeen += 1;
      if (decisionsSeen === 2) {
        replace(session, "COMMIT", async query => {
          stream.pause();
          void query("COMMIT").catch(() => undefined);
          await vi.waitFor(async () => {
            expect(await count()).toBe(3);
          }, 10_000);
          throw new Error("Query read timeout");
        });
      }
      return operating.decide(work);
    };
    expect(await thrownBy(operate(losing, sent))).toEqual({ thrown: expect.any(UnknownCommitError) as Error });
    expect(ready()).toEqual(others);
    await stores.lost;
    const next = await workspace.takeOver();
    const before = await rows();
    const { result } = completed(await operate(workspace.operatingOn(next.saving), sent));
    expect(result.activation).toBe(String(workspace.closed.at(-1)?.activation));
    expect(await rows()).toEqual(before);
  });
});
