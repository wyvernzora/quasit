import { expect, it, vi } from "vitest";

import {
  changeSettings,
  chooseCursor,
  type CursorObservation,
  lookupReceipt,
  readLiveSettings,
  readSavedAutomationStates,
} from "@quasit/api/internal";

import { encodeCursor } from "../../../dist/store/polls/encoded.js";
import type { SavedServices } from "../../../src/api/saved/services.js";
import type { Queryable } from "../../../src/store/queryable.js";
import { decisions, replace } from "../../support/durable/decisions.js";
import { apiOn, refusalOf, there, watchedLogs } from "../../support/saved/api.js";
import { polledInstallation } from "../../support/saved/polling.js";
import { withPostgres } from "../../support/store/database.js";

vi.setConfig({ testTimeout: 60_000 });

const sentinel = "sentinel of the cursor";
const never = () => Promise.resolve(false);
const aNumber = expect.any(Number) as number;
const stale = { status: 409, code: "conflict", reason: "stale" };
const forbidden = { status: 403, code: "forbidden" };
/** The cursor with all that it belongs to, and whether a choice has a receipt. */
const readStored = `SELECT saved::text AS saved,
  EXISTS (SELECT FROM quasit_command_receipt WHERE operation = 'cursor') AS received FROM quasit_cursor AS saved`;

withPostgres("the choice of a cursor", (url, databaseName) => {
  const opening = decisions(url, databaseName);

  /** An installation whose source gave a cursor once, and what is done and seen over its API. */
  async function installation() {
    const workspace = await polledInstallation(url(), opening);
    const { polled, pool, stamp, untilFree, untilInstalled, automationId } = workspace;
    const api = await apiOn(workspace);
    const { via } = api;
    await untilInstalled();
    await polled();
    await untilFree();
    await pool.query("UPDATE quasit_cursor SET cursor = $1", [encodeCursor(sentinel)]);
    const cursorNow = async () => there((await readSavedAutomationStates({ via })).automations[0]?.source).cursor;
    const requestFor = async (choice: "keep" | "clear", observed: CursorObservation, attestedCompatible = true) => ({
      ...{ requestId: (await stamp()).requestId, choice, observed },
      ...(choice === "keep" && { attestedCompatible }),
    });
    const choose = async (request: Parameters<typeof chooseCursor>[1], sender = via) => {
      const answered = await chooseCursor(automationId, request, { via: sender });
      if (answered.state !== "completed") {
        throw new Error("The choice is still pending");
      }
      return answered;
    };
    return { ...workspace, ...api, cursorNow, requestFor, choose };
  }

  /** What a choice did that was made about this. */
  const resultOf = (choice: "keep" | "clear", { savedStream, currentStream, cursorRevision }: CursorObservation) => ({
    ...{ choice, chosenAt: aNumber, before: { stream: savedStream, revision: cursorRevision } },
    after: { stream: currentStream, revision: String(Number(cursorRevision) + 1) },
  });

  it.each([
    { choice: "keep", next: `${sentinel}1` },
    { choice: "clear", next: 1 },
  ] as const)("lets the next poll go on as chosen, which is to $choice it", async ({ choice, next }) => {
    const workspace = await installation();
    const { change, choose, cursor, cursorNow, polled, requestFor, services, untilInstalled, viaOf } = workspace;
    const endLogs = watchedLogs();
    await change({ sends: 0 });
    await untilInstalled();
    const observed = there((await cursorNow()).observed);
    const request = await requestFor(choice, observed);

    const mayOperate = vi.fn().mockResolvedValueOnce(true).mockResolvedValue(false);
    const losing = await viaOf({ operating: { ...services.operating, mayOperate } });
    const refused = [await refusalOf(choose(request, losing))];
    if (choice === "keep") {
      refused.push(await refusalOf(choose({ ...request, attestedCompatible: false })));
      expect(refused[1]).toEqual({ status: 422, code: "rejected", reason: "unattested" });
    }
    expect(refused[0]).toEqual(forbidden);
    expect(await cursorNow()).toMatchObject({ state: "changed", observed });

    const chosen = await choose(request);
    expect(chosen).toMatchObject({ state: "completed", requestId: request.requestId });
    expect(chosen.result).toEqual(resultOf(choice, observed));
    refused.push(await refusalOf(choose(await requestFor("clear", observed))));
    expect(refused.at(-1)).toMatchObject({ ...stale, heads: chosen.heads });
    const after = await cursorNow();
    expect(after).toEqual({ state: choice === "keep" ? "bound" : "none" });
    expect(JSON.stringify([observed, refused, chosen, after, endLogs()])).not.toContain("sentinel");

    await polled();
    expect(await cursor()).toBe(next);
  });

  it("changes nothing if the source cannot be read ahead, or its time is over before it is recorded", async () => {
    const workspace = await installation();
    const { change, choose, cursorNow, pool, requestFor, requesting, services, viaOf } = workspace;
    await change({ sends: 0 });
    const request = await requestFor("clear", there((await cursorNow()).observed));
    const sent: string[] = [];
    const decide: SavedServices["operating"]["decide"] = work =>
      services.operating.decide(scope => {
        const query: Queryable["query"] = async (text, values) => {
          sent.push(text);
          if (text.startsWith("UPDATE quasit_cursor")) {
            // The receipt is found to be too late by this as by the clock.
            await pool.query(
              "INSERT INTO quasit_command_receipt_floor SELECT restore_epoch, 9007199254740991 FROM quasit_workspace",
            );
          }
          return scope.db.query(text, values);
        };
        return work({ ...scope, db: { query } });
      });
    const stored = async () => (await pool.query(readStored)).rows as unknown[];
    const before = await stored();
    const operating = { ...services.operating, decide };
    const unreadable = { query: () => Promise.reject(new Error("The database is slow")) };
    const blind = await viaOf({ operating, starting: { ...requesting, reads: unreadable } });
    expect(await refusalOf(choose(request, blind))).toEqual({ status: 503, code: "unavailable" });
    expect(sent.join("\n")).toContain("quasit_command_receipt");
    expect(sent.join("\n")).not.toMatch(/quasit_activation|quasit_snapshot_task/);

    const late = await refusalOf(choose(request, await viaOf({ operating })));
    expect(sent.join("\n")).toContain("UPDATE quasit_cursor");
    expect(await stored()).toEqual(before);
    expect(late).toEqual({ status: 503, code: "unavailable" });
    expect(await refusalOf(choose(request))).toMatchObject({ status: 410, code: "expired" });
  });

  it("is answered by the next server as it was made, once the answer is lost and the automation is gone", async () => {
    const workspace = await installation();
    const { change, choose, cursorNow, requestFor, requesting, session, stamp, automationId } = workspace;
    await change({ sends: 0 });
    const observed = there((await cursorNow()).observed);
    const request = await requestFor("keep", observed);
    replace(session, "COMMIT", async query => {
      await query("COMMIT");
      throw new Error("Query read timeout");
    });
    expect(await refusalOf(choose(request))).toEqual({ status: 503, code: "unavailable" });

    await opening.terminate(session);
    const { stores } = await workspace.takeOver();
    const { decide } = stores;
    const { services, via, viaOf } = await apiOn({
      ...{ ...workspace, requesting: workspace.requestingOn(stores) },
      ...{ saving: { ...workspace.saving, decide }, operating: { ...workspace.operating, decide } },
    });
    const { heads, ownerGeneration } = await readLiveSettings({ via });
    const seen = { ...(await stamp()), ownerGeneration, liveId: heads.liveId };
    const changes = [{ op: "removeAutomation" as const, automationId }];
    const removed = await changeSettings({ ...seen, intent: "restrict", changes }, { via });

    const answered = await choose(request, via);
    expect(answered).toMatchObject({ state: "completed", requestId: request.requestId, heads: removed.heads });
    expect(answered.result).toEqual(resultOf("keep", observed));
    const unreadable = { query: () => Promise.reject(new Error("Nothing live is read")) };
    const blind = await viaOf({ starting: { ...requesting, reads: unreadable } });
    expect(await choose(request, blind)).toEqual(answered);
    expect(await refusalOf(choose({ ...request, choice: "clear" }, via))).toMatchObject({ reason: "reused" });
    expect(await refusalOf(chooseCursor("another", request, { via }))).toMatchObject({ reason: "reused" });
    expect(await refusalOf(choose(await requestFor("keep", observed), via))).toMatchObject(stale);

    const { requestId } = request;
    expect(await lookupReceipt({ requestId }, { via })).toEqual(answered);
    const without: Partial<SavedServices>[] = [
      { mayRead: never },
      { operating: { ...services.operating, mayOperate: never } },
    ];
    for (const others of without) {
      expect(await refusalOf(lookupReceipt({ requestId }, { via: await viaOf(others) }))).toEqual(forbidden);
    }
  });
});
