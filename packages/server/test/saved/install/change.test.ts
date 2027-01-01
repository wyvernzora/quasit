import { expect, it, vi } from "vitest";

import { gateIds } from "../../../src/saved/activate/decide/gates.js";
import { operate } from "../../../src/saved/activate/operate.js";
import type { Operating } from "../../../src/saved/activate/selection.js";
import type { ChangeOutcome } from "../../../src/saved/install/gates.js";
import { decisions, type Query, replace } from "../../support/durable/decisions.js";
import { installedWorkspace, installOn, isReady, request } from "../../support/saved/installed.js";
import { completed, mail, token, watching } from "../../support/saved/operations.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const renewed = [{ ...token, value: "second value" }];
const storesActivation = (statement: string) => statement.startsWith("INSERT INTO quasit_activation");

withPostgres("the installation of a change", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** An installation that hears of the changes made with `operating`. */
  async function installed() {
    const workspace = await installedWorkspace(url(), opening);
    const { installation, mailId, session } = workspace;
    const operating: Operating = { ...workspace.operating, gates: installation.gates };
    /** Changes that are stored at once and acknowledged only later. */
    const withheld = () => {
      const stored = Promise.withResolvers<undefined>();
      const acknowledged = Promise.withResolvers<undefined>();
      const withholding = watching(operating, statement => {
        if (storesActivation(statement)) {
          replace(session, "COMMIT", async (query: Query) => {
            const answer = await query("COMMIT");
            stored.resolve(undefined);
            await acknowledged.promise;
            return answer;
          });
        }
      });
      return { operating: withholding, stored: stored.promise, acknowledge: acknowledged.resolve };
    };
    const opened = () =>
      vi.waitFor(() => {
        expect(isReady(installation, gateIds.connection(mailId))).toBe(true);
      }, 10_000);
    return { ...workspace, operating, withheld, opened };
  }

  it.each([
    { change: "renewed", changes: renewed, now: [{ credential: "second value", sent: 1, closes: 0 }] },
    { change: "deleted", changes: [{ op: "deleteSecret", name: "token" }], now: [] },
  ])("sends nothing more with a credential that is $change, and drains it once", async ({ changes, now }) => {
    const { installation, transport, command, mailId, openId, withheld, opened } = await installed();
    const answer = Promise.withResolvers<undefined>();
    transport.present.answer = answer.promise;
    const unsent = request(installation, mailId);
    const begun = request(installation, mailId);
    const answered = begun?.send();
    const neighbour = () => {
      const passing = request(installation, openId);
      void passing?.send();
      passing?.release();
    };

    const { operating, stored, acknowledge } = withheld();
    const outcome = operate(operating, await command({ changes, intent: "restrict" }));
    await stored;
    expect(unsent?.send()).toBeUndefined();
    expect(request(installation, mailId)).toBeUndefined();
    neighbour();
    acknowledge(undefined);
    completed(await outcome);
    neighbour();

    if (now.length > 0) {
      await opened();
      const next = request(installation, mailId);
      void next?.send();
      next?.release();
    }
    expect(unsent?.send()).toBeUndefined();
    unsent?.release();
    expect(transport.of(mailId)).toEqual([{ credential: "first value", sent: 1, closes: 0 }, ...now]);
    answer.resolve(undefined);
    await answered;
    expect(begun?.send()).toBeUndefined();
    begun?.release();
    expect(transport.of(mailId)).toEqual([{ credential: "first value", sent: 1, closes: 1 }, ...now]);
    expect(transport.of(openId)).toEqual([{ credential: undefined, sent: 2, closes: 0 }]);
  });

  it("is none of a change that is known to have failed", async () => {
    const { installation, transport, operating, command, mailId, openId } = await installed();
    const earlier = request(installation, mailId);
    const failing = watching(operating, statement => {
      if (storesActivation(statement)) {
        throw new Error("The write failed");
      }
    });
    await expect(operate(failing, await command({ changes: renewed }))).rejects.toThrow("Database request failed");

    expect(earlier?.send()).toBeUndefined();
    await request(installation, mailId)?.send();
    await installation.retry();
    expect(transport.of(mailId)).toEqual([{ credential: "first value", sent: 1, closes: 0 }]);
    expect(transport.of(openId)).toEqual([{ credential: undefined, sent: 0, closes: 0 }]);
  });

  it("starts and opens nothing more once the installation is closed", async () => {
    const { installation, transport, command, mailId, openId, withheld } = await installed();
    const neighbour = request(installation, openId);
    const { operating, stored, acknowledge } = withheld();
    const outcome = operate(operating, await command({ changes: renewed }));
    await stored;
    await installation.close();
    acknowledge(undefined);
    completed(await outcome);
    await installation.retry();

    expect(neighbour?.send()).toBeUndefined();
    expect(request(installation, openId)).toBeUndefined();
    expect(transport.of(mailId)).toEqual([{ credential: "first value", sent: 0, closes: 1 }]);
    expect(transport.of(openId)).toEqual([{ credential: undefined, sent: 0, closes: 1 }]);
  });

  it.each(["committed", "rolledBack"] as const)(
    "releases what was built too late, and opens once the newer change is %s",
    async outcome => {
      const { installation, transport, operating, command, mailId, opened } = await installed();
      const gate = gateIds.connection(mailId);
      let newer: ChangeOutcome | undefined;
      transport.present.onBuild = () => (newer ??= installation.gates.close(0, new Map([[gate, "present"]])));
      completed(await operate(operating, await command({ changes: renewed })));
      const drained = { credential: "first value", sent: 0, closes: 1 };
      const late = { credential: "second value", sent: 0, closes: 1 };
      await vi.waitFor(() => {
        expect(transport.of(mailId)).toEqual([drained, late]);
      }, 10_000);
      expect(isReady(installation, gate)).toBe(false);

      newer?.[outcome]();
      await opened();
      expect(transport.of(mailId)).toEqual([drained, late, { ...late, closes: 0 }]);
    },
  );

  it("opens a newer change over nothing that was read before it", async () => {
    const { transport, operating, command, mailId } = await installed();
    let answer = Promise.resolve();
    const decide: Operating["decide"] = async work => {
      const live = await operating.decide(work);
      await answer;
      return live;
    };
    const installation = await installOn({ decide });
    const hearing = { ...operating, gates: installation.gates };
    const withheld = Promise.withResolvers<undefined>();
    answer = withheld.promise.then(() => undefined);
    completed(await operate(hearing, await command({ changes: renewed })));
    completed(await operate(hearing, await command({ changes: [{ ...token, value: "third value" }] })));
    withheld.resolve(undefined);
    await installation.retry();
    await request(installation, mailId)?.send();
    expect(transport.of(mailId).at(-1)).toEqual({ credential: "third value", sent: 1, closes: 0 });
  });

  it("keeps a connection that is only renamed", async () => {
    const { installation, transport, operating, command, mailId, opened } = await installed();
    const begun = request(installation, mailId);
    const changes = [{ ...mail, connectionId: mailId, name: "post" }];
    completed(await operate(operating, await command({ changes })));
    await opened();
    expect(begun?.isCurrent(mailId)).toBe(true);
    expect(transport.of(mailId)).toEqual([{ credential: "first value", sent: 0, closes: 0 }]);
  });
});
