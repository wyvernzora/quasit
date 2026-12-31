import { expect, it } from "vitest";

import { codes } from "@quasit/core";

import { requestIdOf } from "../../../../src/store/saved/receipts/request-id.js";
import {
  type Command,
  findCommand,
  finishCommand,
  retireReceipts,
  startCommand,
} from "../../../../src/store/saved/receipts/store.js";
import { fakeKey } from "../../../support/fake-key.js";
import { withPostgres } from "../../../support/store/database.js";

import {
  commandOf,
  draftSeq,
  key,
  moveDraft,
  receipts,
  receiptTables,
  start,
  startLocked,
  underLock,
} from "./fixture.js";

const result = Buffer.from("activation 2");

const windowIn = ({ requestId }: Command) => requestId.slice(0, requestId.lastIndexOf("."));

withPostgres("the receipts of commands", url => {
  it("refuse a command whose receipt is gone, also when the clock is set back", async () => {
    const { session, setClock } = await receiptTables(url());
    const command = commandOf();
    expect(await startLocked(session, command)).toEqual({ status: "started" });
    await underLock(session, () => finishCommand(session, command, result));
    await setClock(start + 1_000);
    await underLock(session, () => retireReceipts(session, "0", start + 1_000));
    expect(await receipts(session)).toEqual([]);
    await setClock(start);
    expect(await startLocked(session, command)).toEqual({ status: "expired" });
    // What is retired at the earlier time does not lower the floor.
    await underLock(session, () => retireReceipts(session, "0", start));
    expect(await startLocked(session, command)).toEqual({ status: "expired" });
    expect(await receipts(session)).toEqual([]);
    const later = commandOf({ nonce: "nonce-2", expiresAt: start + 1_001 });
    expect(await startLocked(session, later)).toEqual({ status: "started" });
  });

  it("give the first result to the same command only, whatever the heads and the time are", async () => {
    const { session, observer, setClock } = await receiptTables(url());
    const command = commandOf();
    await underLock(session, async () => {
      await startCommand(session, key, command);
      await moveDraft(session);
      await finishCommand(session, command, result);
    });
    await underLock(session, () => moveDraft(session));
    await setClock(start + 5_000);
    const finished = { status: "finished", result };
    expect(await findCommand(observer, key, command)).toEqual(finished);
    expect(await startLocked(session, command)).toEqual(finished);
    const changes: Partial<Command>[] = [
      { principal: "another@example.test" },
      { operation: "revert" },
      { preconditions: Buffer.from("draft 2") },
      { intent: Buffer.from("name: other plan") },
      // The same bytes in the same order, divided elsewhere.
      { preconditions: Buffer.from("draft 1name"), intent: Buffer.from(": secret plan") },
    ];
    for (const change of changes) {
      expect(await startLocked(session, { ...command, ...change })).toEqual({ status: "conflict" });
    }
    expect(await receipts(session)).toHaveLength(1);
    expect(await draftSeq(session)).toBe("2");
  });

  it("keep a pending command across a retirement and the end of its session, and let it finish once", async () => {
    const { session, observer, setClock } = await receiptTables(url());
    const command = commandOf();
    await startLocked(session, command);
    await setClock(start + 5_000);
    await underLock(session, () => retireReceipts(session, "0", start + 5_000));
    await session.end();
    expect(await startLocked(observer, command)).toEqual({ status: "pending" });
    await underLock(observer, () => finishCommand(observer, command, result));
    const again = underLock(observer, () => finishCommand(observer, command, Buffer.from("activation 3")));
    await expect(again).rejects.toMatchObject({ code: codes.invalid, message: "The command is not pending" });
    expect(await startLocked(observer, command)).toEqual({ status: "finished", result });
  });

  it("leave nothing of a transaction that rolls back", async () => {
    const { session, observer } = await receiptTables(url());
    const command = commandOf();
    const failing = underLock(session, async () => {
      expect(await startCommand(session, key, command)).toEqual({ status: "started" });
      await moveDraft(session);
      await finishCommand(session, command, result);
      throw new Error("the reply was never made");
    });
    await expect(failing).rejects.toThrow("the reply was never made");
    expect(await receipts(observer)).toEqual([]);
    expect(await draftSeq(observer)).toBe("0");
    expect(await findCommand(observer, key, command)).toEqual({ status: "unseen" });
    expect(await startLocked(session, command)).toEqual({ status: "started" });
  });

  it("do not let a command of one restore epoch run in the next", async () => {
    const { session } = await receiptTables(url());
    const sent = commandOf();
    const unsent = commandOf({ nonce: "nonce-2" });
    await startLocked(session, sent);
    await session.query("UPDATE quasit_workspace SET restore_epoch = 1");
    for (const command of [sent, unsent]) {
      expect(await startLocked(session, { ...command, restoreEpoch: "1" })).toEqual({ status: "invalid" });
      // Nor when the ID is made to name the new epoch.
      const requestId = command.requestId.replace(/^1\.0\./, "1.1.");
      expect(await startLocked(session, { ...command, restoreEpoch: "1", requestId })).toEqual({ status: "invalid" });
    }
    expect(await receipts(session)).toMatchObject([{ restore_epoch: "0", request_id: sent.requestId, result: null }]);
  });

  it("start a command only before its window closes, by the clock of the database", async () => {
    const { session, setClock } = await receiptTables(url());
    const command = commandOf();
    await setClock(start + 1_000);
    expect(await startLocked(session, command)).toEqual({ status: "expired" });
    expect(await receipts(session)).toEqual([]);
    await setClock(start + 999.5);
    expect(await startLocked(session, command)).toEqual({ status: "started" });
  });

  it("start one command for each nonce of a window, each with a result of its own", async () => {
    const { session } = await receiptTables(url());
    const first = commandOf({ nonce: "nonce-1" });
    const second = commandOf({ nonce: "nonce-2" });
    expect(windowIn(second)).toBe(windowIn(first));
    for (const command of [first, second]) {
      expect(await startLocked(session, command)).toEqual({ status: "started" });
      expect(await startLocked(session, command)).toEqual({ status: "pending" });
    }
    const otherResult = Buffer.from("activation 3");
    await underLock(session, () => finishCommand(session, first, result));
    expect(await startLocked(session, second)).toEqual({ status: "pending" });
    await underLock(session, () => finishCommand(session, second, otherResult));
    expect(await startLocked(session, first)).toEqual({ status: "finished", result });
    expect(await startLocked(session, second)).toEqual({ status: "finished", result: otherResult });
  });

  it("start no command with a nonce of another form", async () => {
    const { session } = await receiptTables(url());
    const command = commandOf();
    const withNonce = (nonce: string) => ({ ...command, requestId: requestIdOf(windowIn(command), nonce) });
    for (const nonce of ["", "a.b", "a b", "\u00e9", "nonce-1\n", "n".repeat(129)]) {
      expect(await startLocked(session, withNonce(nonce))).toEqual({ status: "invalid" });
    }
    expect(await startLocked(session, { ...command, requestId: windowIn(command) })).toEqual({ status: "invalid" });
    expect(await receipts(session)).toEqual([]);
    expect(await startLocked(session, withNonce("n".repeat(128)))).toEqual({ status: "started" });
  });

  it("start no command in a window that was not issued to its principal", async () => {
    const { session } = await receiptTables(url());
    const command = commandOf();
    const window = windowIn(command);
    const lastCode = window.charCodeAt(window.length - 1);
    // The last character of a tag has two bits that say nothing, and an issued tag has them unset.
    const respelled = window.slice(0, -1) + String.fromCharCode(lastCode + 1);
    const tagBytes = (text: string) => Buffer.from(text.slice(-43), "base64url");
    expect(tagBytes(respelled)).toEqual(tagBytes(window));
    const windows = [
      "",
      "...",
      window.replace(/^1/, "2"),
      window.replace(/^1\.0/, "1.1"),
      window.replace(String(start + 1_000), String(start + 9_000)),
      window.slice(0, -43) + "A".repeat(43),
      window.slice(0, -1),
      respelled,
    ];
    for (const altered of windows) {
      const requestId = requestIdOf(altered, "nonce-1");
      expect(await startLocked(session, { ...command, requestId })).toEqual({ status: "invalid" });
    }
    const stolen = { ...command, principal: "another@example.test" };
    expect(await startLocked(session, stolen)).toEqual({ status: "invalid" });
    const forged = underLock(session, () => startCommand(session, fakeKey(8), command));
    expect(await forged).toEqual({ status: "invalid" });
    expect(await receipts(session)).toEqual([]);
  });

  it.each([
    ["an empty operation", ""],
    ["an operation that UTF-8 does not carry", "\ud800"],
  ])("are not made for %s", async (_, operation) => {
    const { session } = await receiptTables(url());
    const started = startLocked(session, { ...commandOf(), operation });
    await expect(started).rejects.toMatchObject({ code: codes.invalid });
  });

  it("are retired no later than the database's clock, and only once finished and closed", async () => {
    const { session, setClock } = await receiptTables(url());
    const closed = commandOf({ nonce: "closed" });
    const open = commandOf({ nonce: "open", expiresAt: start + 1_001 });
    const unsent = commandOf({ nonce: "unsent", expiresAt: start + 1_001 });
    for (const command of [closed, open]) {
      await startLocked(session, command);
      await underLock(session, () => finishCommand(session, command, result));
    }
    // Nearer to the next millisecond, at which the other two windows close.
    await setClock(start + 1_000.9);
    await underLock(session, () => retireReceipts(session, "0", start + 60_000));
    expect(await receipts(session)).toMatchObject([{ request_id: open.requestId }]);
    expect(await startLocked(session, unsent)).toEqual({ status: "started" });
  });

  it("are retired in one restore epoch without a change to another", async () => {
    const { session, setClock } = await receiptTables(url());
    const command = commandOf();
    await startLocked(session, command);
    await underLock(session, () => finishCommand(session, command, result));
    await setClock(start + 5_000);
    await underLock(session, () => retireReceipts(session, "1", start + 5_000));
    expect(await startLocked(session, command)).toEqual({ status: "finished", result });
    // Only the floor of the other epoch could refuse this one.
    await setClock(start);
    expect(await startLocked(session, commandOf({ nonce: "nonce-2" }))).toEqual({ status: "started" });
  });

  it("do not show who sent a command or what was in it", async () => {
    const { session } = await receiptTables(url());
    const command = commandOf();
    await startLocked(session, command);
    const [row] = await receipts(session);
    const stored =
      JSON.stringify(row) +
      Object.values(row ?? {})
        .map(String)
        .join();
    expect(stored).toContain(command.requestId);
    for (const secret of [command.principal, command.operation, "draft 1", "secret plan", key.toString("latin1")]) {
      expect(stored).not.toContain(secret);
    }
  });

  it("do not show that two commands were the same but for their request IDs", async () => {
    const { session } = await receiptTables(url());
    await startLocked(session, commandOf({ nonce: "nonce-1" }));
    await startLocked(session, commandOf({ nonce: "nonce-2" }));
    const bindings = (await receipts(session)).map(({ binding }) => binding.toString("hex"));
    expect(new Set(bindings).size).toBe(2);
  });
});
