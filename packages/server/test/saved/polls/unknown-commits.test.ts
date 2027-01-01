import { expect, it, vi } from "vitest";

import { UnknownCommitError } from "../../../dist/store/lock/decision.js";
import { reconcilePolls } from "../../../dist/store/polls/reconcile.js";
import { decisions, replace } from "../../support/durable/decisions.js";
import { polledInstallation, type PolledInstallation } from "../../support/saved/polling.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

/** As the next server does, which lets go of what the one before had reserved. */
async function begun({ database, stores }: Awaited<ReturnType<PolledInstallation["takeOver"]>>) {
  const { decide } = stores;
  await decide(({ db }) => db.query("UPDATE quasit_workspace SET owner_generation = owner_generation + 1"));
  await reconcilePolls(decide);
  return database;
}

/** Have the next commit on the lock session arrive, or not, with its answer lost, and the next server take the lock. */
function losing({ present, session, takeOver }: PolledInstallation, arrives: boolean) {
  replace(session, "COMMIT", async query => {
    await (arrives && query("COMMIT"));
    present.database = takeOver().then(begun);
    throw new Error("Query read timeout");
  });
}

withPostgres("a poll whose commit nobody knows the end of", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  it.each([
    { arrives: true, end: { disposition: "admitted", started: true }, cursorAfter: 1 },
    { arrives: false, end: { disposition: "interrupted", started: false }, cursorAfter: undefined },
  ])("is not decided again, if its decision arrives: $arrives", async ({ arrives, end, cursorAfter }) => {
    const installation = await polledInstallation(url(), opening, { does: { sends: 1 } });
    const { cursor, polled, present, server, stored, untilFree } = installation;
    server.meanwhile(() => {
      losing(installation, arrives);
      return Promise.resolve();
    });
    await expect(polled()).rejects.toThrow(UnknownCommitError);
    await present.database;
    await untilFree();
    expect(server.calls).toHaveLength(1);
    expect(await stored()).toMatchObject([end]);
    expect(await cursor()).toBe(cursorAfter);
  });

  it("asks nothing if its reservation arrives, which the next server lets go of", async () => {
    const installation = await polledInstallation(url(), opening, { does: { sends: 1 } });
    const { cursor, isFree, polled, present, server, stored } = installation;
    losing(installation, true);
    await expect(polled()).rejects.toThrow(UnknownCommitError);
    await present.database;
    expect(server.calls).toEqual([]);
    expect(await stored()).toMatchObject([{ disposition: "interrupted", started: false }]);
    expect([await cursor(), await isFree()]).toEqual([undefined, true]);
  });
});
