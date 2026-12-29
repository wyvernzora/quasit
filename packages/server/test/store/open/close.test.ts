import { Socket } from "node:net";

import { expect, it, onTestFinished, vi } from "vitest";

import { codes, QuasitError } from "@quasit/core";

import { openPostgres } from "../../../src/store/open/postgres.js";
import { limits, withPostgres } from "../../support/store/database.js";
import { openRelay } from "../../support/store/relay.js";

/** Resolve to whether `promise` settles within `ms`. */
function settlesWithin(promise: Promise<unknown>, ms: number) {
  return Promise.race([promise.then(() => true), new Promise(resolve => setTimeout(resolve, ms, false))]);
}

/** The sockets opened to the relay from now until the test finishes: those of the store's connections. */
function socketsTo(relay: { url: string }) {
  const port = Number(new URL(relay.url).port);
  const connect = vi.spyOn(Socket.prototype, "connect");
  onTestFinished(() => {
    connect.mockRestore();
  });
  return () => connect.mock.contexts.filter((_, i) => (connect.mock.calls[i] as unknown[])[0] === port) as Socket[];
}

withPostgres("a database that stops answering", url => {
  it("is closed within a bound, and every connection to it is closed", async () => {
    const relay = await openRelay(url());
    onTestFinished(() => relay.close());
    const sockets = socketsTo(relay);
    const db = await openPostgres(relay.url, limits);
    await db.runs.create({ runId: "run-1", task: "example", startedAt: 1 });
    // The lock connection and one pool connection.
    expect(sockets().map(socket => socket.destroyed)).toEqual([false, false]);
    relay.silence();
    const started = performance.now();
    expect(await settlesWithin(db.close(), 3_000)).toBe(true);
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(sockets().map(socket => socket.destroyed)).toEqual([true, true]);
  });

  it("waits for a pool connection that has stopped answering, then destroys it", async () => {
    const relay = await openRelay(url());
    onTestFinished(() => relay.close());
    const sockets = socketsTo(relay);
    const db = await openPostgres(relay.url, limits);
    await db.runs.create({ runId: "run-2", task: "example", startedAt: 1 });
    expect(sockets().map(socket => socket.destroyed)).toEqual([false, false]);
    // The pool's connection was made after the lock's. The lock connection still ends at once.
    relay.silence(1);
    const started = performance.now();
    expect(await settlesWithin(db.close(), 3_000)).toBe(true);
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(sockets().map(socket => socket.destroyed)).toEqual([true, true]);
  });

  it("rejects a store call within the client-side query timeout", async () => {
    const relay = await openRelay(url());
    onTestFinished(() => relay.close());
    const db = await openPostgres(relay.url, limits);
    onTestFinished(() => db.close());
    // The pool holds a connection, so the call below waits on a query, not on a new connection.
    expect(await db.triggers.get("flow#claim")).toBeUndefined();
    relay.silence();
    const started = performance.now();
    const call = db.triggers.get("flow#claim").catch((error: unknown) => error);
    const error = await Promise.race([call, new Promise(resolve => setTimeout(resolve, 4_000, "still waiting"))]);
    const elapsed = performance.now() - started;
    expect(error).toBeInstanceOf(QuasitError);
    expect(error).toMatchObject({ code: codes.unavailable });
    // The statement timeout plus one second. The silent server cannot cancel anything itself.
    expect(elapsed).toBeGreaterThan(limits.statementTimeoutMs + 900);
    expect(elapsed).toBeLessThan(limits.statementTimeoutMs + 1_500);
  });
});
