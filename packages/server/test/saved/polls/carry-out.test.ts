import { setTimeout } from "node:timers/promises";

import { expect, it, vi } from "vitest";

import type { Json } from "@quasit/core";

import { claimLeases } from "../../../dist/store/leases/acquisition.js";
import { decisions } from "../../support/durable/decisions.js";
import { token } from "../../support/saved/operations.js";
import { type Does, polledInstallation, runIdOf } from "../../support/saved/polling.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const endless = () => new Promise<never>(() => undefined);

interface Ending {
  readonly what: string;
  readonly does: Does;
  readonly task?: string;
  /** Done once the source has called its tool. */
  readonly stops?: boolean;
  readonly stored: readonly [string, string?];
  readonly cursor?: Json;
}

const endings: readonly Ending[] = [
  { what: "no items", does: { ends: "empty" }, stored: ["empty"], cursor: 1 },
  { what: "an error", does: { ends: "throws" }, stored: ["failed", "internal"] },
  { what: "an output without items", does: { ends: "amiss" }, stored: ["failed", "invalid"] },
  { what: "the end of its time", does: { sends: 1 }, task: "hasty", stored: ["failed", "timeout"] },
  { what: "a stop", does: { sends: 1 }, stops: true, stored: ["cancelled"] },
];

withPostgres("a poll of a saved automation", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it("starts one run with what its source returned, and the next one goes on from the cursor", async () => {
    const installation = await polledInstallation(url(), opening, { does: { claims: true } });
    const { change, connection, operate, untilInstalled } = installation;
    const { cursor, log, output, polled, requesting, stored, untilFree, automationId } = installation;
    const claim = () => requesting.transact(({ db }) => claimLeases(db, { keys: ["work"], ttlSeconds: 600, limit: 1 }));
    for (const after of [0, 1]) {
      const runId = runIdOf(await polled());
      // The run has the lease of the poll, which it gives back, or the next poll would claim nothing.
      await expect(output(runId)).resolves.toEqual({ items: [{ after, claimed: ["work"] }], again: [] });
      expect(await cursor()).toBe(after + 1);
      await untilFree();
      // Neither another name of its connection nor another secret of the same account is another stream.
      await operate([
        { ...connection, name: "post" },
        { ...token, value: "second value" },
      ]);
      await untilInstalled();
      expect(log.at(-1)).toEqual({
        ...{ level: "info", msg: "poll ended", automation: automationId, outcome: "admitted", runId },
      });
    }
    expect(await claim()).toHaveLength(1);
    const started = { disposition: "admitted", reason: null, started: true };
    expect(await stored()).toEqual([started, started]);
    await change({ claims: true, sends: 0 });
    await expect(polled()).resolves.toMatchObject({ state: "unconfirmed", reuse: { changed: ["settingsDigest"] } });
  });

  it.each(endings)("is decided once by $what", async ({ does, task, stops, stored, cursor }) => {
    const installation = await polledInstallation(url(), opening, { does, ...(task && { task }) });
    const { asked, isFree, log, polled, polls, runs, server, automationId } = installation;
    server.present.onSend = endless;
    const request = await asked();
    const polling = polled(request);
    if (stops) {
      await vi.waitFor(() => {
        expect(server.calls).toHaveLength(1);
      }, 20_000);
      await polls.stop(request.decisionId);
    }
    const [disposition, reason = null] = stored;
    await expect(polling).resolves.toMatchObject({ state: "decided", poll: { disposition } });
    expect(await installation.stored()).toEqual([{ disposition, reason, started: false }]);
    expect([await installation.cursor(), await isFree(), await runs()]).toEqual([cursor, true, []]);
    const line = {
      msg: "poll ended",
      automation: automationId,
      outcome: disposition,
      ...(reason && { error: reason }),
    };
    expect(log).toEqual([{ level: reason ? "error" : "info", ...line }]);
  });

  it("is decided in time by a tool that does not let go, which alone keeps the automation", async () => {
    const installation = await polledInstallation(url(), opening, { does: { reads: true }, task: "hasty" });
    const { asked, host, isFree, polled, polls, stored } = installation;
    const read = Promise.withResolvers<undefined>();
    Object.assign(host.keyValues, { get: () => read.promise });
    const { answer, settled } = polls.poll(await asked());
    await expect(answer).resolves.toMatchObject({ poll: { disposition: "failed", reason: "timeout" } });
    expect([await isFree(), await polled()]).toEqual([false, { state: "refused", reason: "busy" }]);
    read.resolve(undefined);
    await settled;
    expect([await isFree(), await stored()]).toEqual([
      true,
      [{ disposition: "failed", reason: "timeout", started: false }],
    ]);
  });

  it("is not reserved once it was stopped", async () => {
    const { asked, log, polls, stored } = await polledInstallation(url(), opening);
    const { answer } = polls.poll(await asked());
    await polls.close();
    await expect(answer).resolves.toEqual({ state: "refused", reason: "stopped" });
    expect([await stored(), log]).toEqual([[], []]);
  });

  it("closes only once the last query that looks for its reservation has ended", async () => {
    const { asked, polls, querying } = await polledInstallation(url(), opening, { does: { sends: 1 } });
    const looking = Promise.withResolvers<undefined>();
    const order: string[] = [];
    querying(async (query, text) => {
      const answer = await query();
      if (text.includes("quasit_poll_attempt")) {
        looking.resolve(undefined);
        await setTimeout(1_000);
        order.push("looked");
      }
      return answer;
    });
    polls.poll(await asked());
    await looking.promise;
    await polls.close();
    order.push("closed");
    expect(order).toEqual(["looked", "closed"]);
  });

  it("returns the same items again after its target refused them", async () => {
    const installation = await polledInstallation(url(), opening, { does: { ends: "unfit" } });
    const { cursor, polled, stored } = installation;
    await polled();
    await polled();
    const refused = { disposition: "refused", reason: "invalid", started: false };
    expect([await stored(), await cursor()]).toEqual([[refused, refused], undefined]);
  });

  it("starts its run once the connection of the target is installed, and asks its source once", async () => {
    const installation = await polledInstallation(url(), opening, { does: { sends: 1 } });
    const { output, polled, present, server } = installation;
    server.meanwhile(() => {
      present.isInstalling = true;
      void setTimeout(1_500).then(() => {
        present.isInstalling = false;
      });
      return Promise.resolve();
    });
    const answer = await polled();
    expect(present.isInstalling).toBe(false);
    await expect(output(runIdOf(answer))).resolves.toMatchObject({ items: [{ after: 0 }] });
    expect(server.calls).toHaveLength(1);
  });
});
