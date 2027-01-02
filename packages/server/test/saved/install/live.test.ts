import { setImmediate } from "node:timers/promises";

import { expect, it, onTestFinished, vi } from "vitest";

import { gateIds } from "../../../src/saved/activate/decide/gates.js";
import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import { operate } from "../../../dist/saved/activate/operate.js";
import { secretSealer } from "../../../src/sealing/secret-store.js";
import { decisions, type Query, replace, thrownBy } from "../../support/durable/decisions.js";
import { fakeKey } from "../../support/fake-key.js";
import { installedWorkspace, installOn, isReady, request } from "../../support/saved/installed.js";
import { completed, madeBy, mail, token, watching } from "../../support/saved/operations.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const renewed = [{ ...token, value: "second value" }];

withPostgres("the opening of what is live", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("keeps shut what a lost commit closed until the next owner opens what is live", async () => {
    const workspace = await installedWorkspace(url(), opening);
    const { installation, command, session, stores, transport, mailId, openId } = workspace;
    const operating = { ...workspace.operating, gates: installation.gates };
    const losing = watching(operating, statement => {
      if (statement.startsWith("INSERT INTO quasit_activation")) {
        replace(session, "COMMIT", async (query: Query) => {
          await query("COMMIT");
          throw new Error("Query read timeout");
        });
      }
    });
    const thrown = await thrownBy(operate(losing, await command({ changes: renewed })));
    expect(thrown).toEqual({ thrown: expect.any(UnknownCommitError) as Error });
    await installation.retry();
    expect([mailId, openId].map(id => isReady(installation, gateIds.connection(id)))).toEqual([false, true]);
    await stores.lost;

    const next = await installOn((await workspace.takeOver()).saving);
    await request(next, mailId)?.send();
    expect(transport.of(mailId).at(-1)).toEqual({ credential: "second value", sent: 1, closes: 0 });
  });

  it("opens all that is there but the connections that cannot be used, and tries these again when asked", async () => {
    const workspace = await installedWorkspace(url(), opening);
    const { change, command, pool, transport, mailId, openId, operating } = workspace;
    const nobodys = { ...mail, name: "nobodys", auth: { ...mail.auth, secret: "found", account: null } };
    /** Switched off, and of a task that is not there. */
    const nightly = {
      ...{ op: "setAutomation", name: "nightly", enabled: false, taskId: "nobody" },
      producer: { kind: "schedule", cron: "0 8 * * *" },
    };
    const found = { ...token, name: "found", account: null };
    const { result } = completed(await change([{ ...mail, name: "refused", auth: null }, nobodys, nightly, found]));
    const [refusedId = "", nobodysId = "", automationId = ""] = madeBy(result);
    const unreadable = await secretSealer(fakeKey(8))("token", "another value");
    await pool.query("UPDATE quasit_secrets SET value = $1 WHERE name = 'token'", [unreadable]);
    transport.present.refused = refusedId;
    let reads = 0;
    const decide: typeof operating.decide = work => {
      reads += 1;
      return operating.decide(work);
    };
    const installation = await installOn({ decide });
    const others = [gateIds.connection(openId), gateIds.automation(automationId), gateIds.server];
    const gates = [...[mailId, refusedId, nobodysId].map(gateIds.connection), ...others];
    const ready = () => gates.filter(gate => isReady(installation, gate));

    const refused = { connectionId: refusedId, code: "connection_refused" };
    const problems = [{ connectionId: mailId, code: "secret_unreadable" }, refused];
    expect(ready()).toEqual(others);
    expect(installation.state().isUnread).toBe(false);
    expect(new Set(installation.state().problems)).toEqual(new Set(problems));

    await pool.query("UPDATE quasit_secrets SET value = $1 WHERE name = 'token'", [
      await operating.sealSecret("token", "third value"),
    ]);
    await installation.retry();
    expect(ready()).toEqual([gateIds.connection(mailId), ...others]);
    expect(installation.state().problems).toEqual([refused]);

    const readBefore = reads;
    const changes = [{ op: "removeAutomation", automationId }];
    completed(await operate({ ...operating, gates: installation.gates }, await command({ changes })));
    await setImmediate();
    expect(reads).toBe(readBefore);
  });

  it("reads what is live once, and again after a while when it could not be read after a commit", async () => {
    const { operating, command, mailId } = await installedWorkspace(url(), opening);
    let reads = 0;
    let isFailing = false;
    const decide: typeof operating.decide = work => {
      reads += 1;
      return isFailing ? Promise.reject(new Error("No answer")) : operating.decide(work);
    };
    const installation = await installOn({ decide });
    expect(reads).toBe(1);
    const isOpen = () => isReady(installation, gateIds.connection(mailId));

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    isFailing = true;
    const change = async (changes: readonly unknown[]) =>
      completed(await operate({ ...operating, gates: installation.gates }, await command({ changes })));
    await change(renewed);
    await expect(installation.retry()).rejects.toThrow("No answer");
    await vi.advanceTimersByTimeAsync(30_000);
    expect(reads).toBe(4);
    expect(installation.state().isUnread).toBe(true);
    isFailing = false;
    await vi.advanceTimersByTimeAsync(29_999);
    expect([reads, isOpen()]).toEqual([4, false]);
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    await vi.waitFor(() => {
      expect(isOpen()).toBe(true);
    }, 10_000);
    expect(installation.state().isUnread).toBe(false);

    isFailing = true;
    await change([token]);
    await expect(installation.retry()).rejects.toThrow("No answer");
    // Nothing is left that would have to be read.
    await change([{ op: "deleteSecret", name: "token" }]);
    await installation.retry();
    expect(installation.state().isUnread).toBe(false);
  });
});
