import { once } from "node:events";
import { createConnection, createServer, Socket } from "node:net";

import { DBOSClient, type GetWorkflowsInput } from "@dbos-inc/dbos-sdk";
import { beforeAll, expect, it, onTestFinished, vi } from "vitest";

import { digestOf } from "../../../dist/durable/admission/catalog.js";
import { type AdmittedRun, sealedInputReader } from "../../../dist/durable/history/input.js";
import { openSealedReads, type SealedReads, type SealedReadsOptions } from "../../../dist/durable/history/read-pool.js";
import { openDatabase } from "../../../dist/durable/start-up/database.js";
import { holdLock } from "../../support/durable/lock.ts";
import { asAdmin, randomName, withPostgres } from "../../support/store/database.js";
import { openRelay } from "../../support/store/relay.ts";

/** Longer than a test may take, for each bound that is not the one a test is about. */
const never = 60_000;
const unbounded = { connectionTimeoutMs: never, statementTimeoutMs: never, watchdogMs: never };
const patient = { maxConcurrent: 1, timeoutMs: never };
const sealed = "sealed text";
const unavailable = { failure: "unavailable" };
const lockRuns = "BEGIN; LOCK TABLE dbos.workflow_status";

/** The sockets opened to the port of this URL from now until the test finishes. */
function socketsTo(url: string) {
  const port = Number(new URL(url).port);
  const connect = vi.spyOn(Socket.prototype, "connect");
  onTestFinished(() => {
    connect.mockRestore();
  });
  return () => connect.mock.contexts.filter((_, i) => (connect.mock.calls[i] as unknown[])[0] === port) as Socket[];
}

/** A peer that takes every connection, says `greeting` to whoever speaks first, and never closes. */
async function openPeer(greeting = "") {
  const server = createServer({ allowHalfOpen: true }, socket => {
    socket.on("error", () => undefined).once("data", () => socket.write(greeting));
    onTestFinished(() => void socket.destroy());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => void server.close());
  const peer = new URL("postgres://user:password@127.0.0.1/none");
  peer.port = String((server.address() as { port: number }).port);
  return peer.toString();
}

/** A message of the protocol. */
function message(type: string, ...fields: string[]) {
  const body = fields.map(field => `${field}\0`).join("");
  const length = Buffer.alloc(4);
  length.writeInt32BE(body.length + 4);
  return `${type}${length.toString("latin1")}${body}`;
}

/**
 * A relay that passes on nothing the client sends once the server has cancelled a statement of its connection, the end
 * of the stream included. It lets go of the server when the client's socket is gone, not only half closed, which it can
 * tell only by writing to it.
 */
async function openDeafRelay(url: string) {
  const { hostname, port } = new URL(url);
  const server = createServer({ allowHalfOpen: true }, client => {
    const upstream = createConnection({ host: hostname, port: Number(port) });
    let isDeaf = false;
    upstream.on("error", () => undefined).on("close", () => client.destroy());
    upstream.on("data", (chunk: Buffer) => {
      isDeaf ||= chunk.includes("C57014\0");
      client.write(chunk);
    });
    client.on("data", (chunk: Buffer) => isDeaf || upstream.write(chunk));
    client.on("end", () => isDeaf || upstream.end());
    const probe = setInterval(() => isDeaf && client.write(message("S", "probe", "")), 20);
    client.on("error", () => undefined);
    client.on("close", () => {
      clearInterval(probe);
      upstream.destroy();
    });
    onTestFinished(() => void client.destroy());
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => void server.close());
  const relayed = new URL(url);
  relayed.host = `127.0.0.1:${String((server.address() as { port: number }).port)}`;
  return relayed.toString();
}

const openOf = (sockets: Socket[]) => sockets.filter(socket => !socket.destroyed);

/** Has the server end the sessions of this name. */
const endSessions = (name: string) =>
  asAdmin("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = $1", undefined, [name]);

/** Keeps each call to the library, which goes on after its caller has given up. */
function watched(reads: SealedReads) {
  const calls: Promise<unknown>[] = [];
  const settled = vi.fn();
  const listWorkflows = (input: GetWorkflowsInput) => {
    const call = reads.listWorkflows(input);
    calls.push(call);
    call.then(settled, settled);
    return call;
  };
  return { listWorkflows, calls, settled };
}

withPostgres("reads of sealed arguments on sessions of their own", (url, database) => {
  let run: AdmittedRun;

  beforeAll(async () => {
    const library = await openDatabase({ url: url(), sessions: 2 });
    await library.createTables();
    await library.close();
    const client = await DBOSClient.create({ systemDatabaseUrl: url(), applicationName: "quasit" });
    run = { id: randomName("run"), epoch: "engine-retained", digest: digestOf(sealed) };
    const options = { workflowName: "run", workflowID: run.id, queueName: "never-received", appVersion: run.epoch };
    await client.enqueue(options, sealed);
    await client.destroy();
  });

  /** Reads whose sessions carry a name of their own, by which the database counts them. */
  function open(options: Partial<SealedReadsOptions> = {}, bounds: Partial<SealedReadsOptions> = unbounded) {
    const name = randomName("reads");
    const named = new URL(options.url ?? url());
    named.searchParams.set("application_name", name);
    const count = async (condition: string) => {
      const sql = `SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND ${condition}`;
      return ((await asAdmin(sql, undefined, [name])).rows[0] as { n: number }).n;
    };
    const opening = openSealedReads({ ...bounds, ...options, url: named.toString() });
    onTestFinished(() =>
      opening.then(
        reads => reads.close(),
        () => undefined,
      ),
    );
    return {
      opening,
      name,
      sessions: () => count("true"),
      blocked: () => count("wait_event_type = 'Lock'"),
    };
  }

  /** A relay to the database, and the sockets opened to it, which are only those of the reads. */
  async function relayed() {
    const relay = await openRelay(url());
    onTestFinished(() => relay.close());
    return { relay, sockets: socketsTo(relay.url) };
  }

  async function lock() {
    const unlock = await holdLock(database, lockRuns);
    let released: Promise<void> | undefined;
    const release = () => (released ??= unlock());
    onTestFinished(release);
    return release;
  }

  /** Waits less than the 10 seconds after which the pool ends an idle session, which would hide one that was left. */
  const becomes = (count: () => Promise<number>, expected: number) =>
    expect.poll(count, { timeout: 8_000, interval: 20 }).toBe(expected);

  it("reads with the defaults, and one read after another on one session", async () => {
    const { opening, sessions } = open({}, {});
    const read = sealedInputReader(await opening, { maxConcurrent: 2, timeoutMs: 5_000 });
    expect(await read(run)).toEqual({ sealed });
    expect(await read(run)).toEqual({ sealed });
    expect(await sessions()).toBe(1);
  });

  it("has the server end a statement that is blocked, which frees its place and its session", async () => {
    const { opening, blocked } = open({ sessions: 1, statementTimeoutMs: 500, watchdogMs: 10_000 });
    const library = watched(await opening);
    const read = sealedInputReader(library, patient);
    const unlock = await lock();
    expect(await read(run)).toEqual(unavailable);
    // 57014 is the server's own, so the statement has ended there although the lock is still held.
    await expect(library.calls[0]).rejects.toMatchObject({ code: "57014" });
    expect(await blocked()).toBe(0);
    await unlock();
    expect(await read(run)).toEqual({ sealed });
    expect(library.calls).toHaveLength(2);
  });

  it("opens no session beyond its limit, and frees none before a call has settled", async () => {
    const { opening, sessions, blocked } = open({ sessions: 2, connectionTimeoutMs: 1_000 });
    const reads = await opening;
    const library = watched(reads);
    const read = sealedInputReader(library, { maxConcurrent: 2, timeoutMs: 50 });
    const unlock = await lock();
    expect(await Promise.all([read(run), read(run)])).toEqual([unavailable, unavailable]);
    await becomes(blocked, 2);
    // Another reader has a place for a third read, so that it is the sessions that have run out.
    const third = watched(reads);
    const reading = sealedInputReader(third, { maxConcurrent: 1, timeoutMs: 5_000 })(run);
    expect(await reading).toEqual(unavailable);
    expect(await sessions()).toBe(2);
    await expect(third.calls[0]).rejects.toThrow("timeout exceeded when trying to connect");
    expect(await read(run)).toEqual(unavailable);
    expect(library.calls).toHaveLength(2);
    expect(library.settled).not.toHaveBeenCalled();
    await unlock();
    await Promise.all(library.calls);
    expect(await sealedInputReader(reads, patient)(run)).toEqual({ sealed });
    expect(await sessions()).toBe(2);
  });

  it("destroys a session whose peer goes silent under a query, and does not repeat the query", async () => {
    const { relay, sockets } = await relayed();
    const { opening } = open({ url: relay.url, sessions: 1, watchdogMs: 1_000 });
    const library = watched(await opening);
    const read = sealedInputReader(library, { maxConcurrent: 1, timeoutMs: 5_000 });
    const unlock = await lock();
    const reading = read(run);
    relay.silence();
    expect(await reading).toEqual(unavailable);
    expect(library.settled).toHaveBeenCalledTimes(1);
    await expect(library.calls[0]).rejects.toThrow("Query read timeout");
    expect(sockets().map(socket => socket.destroyed)).toEqual([true]);
    await unlock();
    // The relay forwards what connects from now on.
    expect(await sealedInputReader(library, patient)(run)).toEqual({ sealed });
    expect(sockets()).toHaveLength(2);
  });

  it("does not repeat a read whose session the server has ended", async () => {
    const { relay, sockets } = await relayed();
    const { opening, name, blocked } = open({ url: relay.url, sessions: 1 });
    const library = watched(await opening);
    const read = sealedInputReader(library, patient);
    const unlock = await lock();
    const reading = read(run);
    await becomes(blocked, 1);
    await endSessions(name);
    await unlock();
    // Repeated, it would now succeed.
    expect(await reading).toEqual(unavailable);
    await expect(library.calls[0]).rejects.toMatchObject({ code: "57P01" });
    expect(sockets()).toHaveLength(1);
    expect(await read(run)).toEqual({ sealed });
  });

  it("reads again after a session that was idle has ended", async () => {
    const { opening, name, sessions } = open({ sessions: 1 });
    const read = sealedInputReader(await opening, patient);
    expect(await read(run)).toEqual({ sealed });
    await endSessions(name);
    await becomes(sessions, 0);
    expect(await read(run)).toEqual({ sealed });
  });

  it("tries once for each read while the database cannot be reached, and reads again once it can", async () => {
    const { relay, sockets } = await relayed();
    await relay.close();
    const { opening } = open({ url: relay.url });
    const read = sealedInputReader(await opening, patient);
    expect(sockets()).toHaveLength(1);
    expect(await read(run)).toEqual(unavailable);
    expect(await read(run)).toEqual(unavailable);
    expect(sockets()).toHaveLength(3);
    const reopened = await openRelay(url(), Number(new URL(relay.url).port));
    onTestFinished(() => reopened.close());
    expect(await read(run)).toEqual({ sealed });
  });

  it("gives up connecting to a peer that takes the connection and says nothing", async () => {
    const peer = await openPeer();
    const sockets = socketsTo(peer);
    const { opening } = open({ url: peer, connectionTimeoutMs: 500 });
    const library = watched(await opening);
    expect(await sealedInputReader(library, patient)(run)).toEqual(unavailable);
    await expect(library.calls[0]).rejects.toThrow("connection timeout");
    expect(sockets().map(socket => socket.destroyed)).toEqual([true, true]);
  });

  it.each([
    [
      "a server that asks for a password the URL does not have",
      "client password must be a string",
      () => {
        const passwordless = new URL(url());
        passwordless.password = "";
        // Relayed, so that the sockets of the reads can be told from the test's own.
        return openRelay(passwordless.toString()).then(relay => {
          onTestFinished(() => relay.close());
          return relay.url;
        });
      },
    ],
    [
      "a peer that refuses the session and keeps the connection",
      "too many",
      () => openPeer(message("E", "SFATAL", "C53300", "Mtoo many", "")),
    ],
  ])("keeps no socket open to %s", async (_, reason, openRefusing) => {
    const refusing = await openRefusing();
    const sockets = socketsTo(refusing);
    const { opening } = open({ url: refusing });
    const library = watched(await opening);
    const read = sealedInputReader(library, patient);
    for (let reads = 1; reads <= 20; reads += 1) {
      expect(await read(run)).toEqual(unavailable);
      // None, since the pool counts no session once the read has failed.
      expect(openOf(sockets())).toHaveLength(0);
    }
    await expect(library.calls[0]).rejects.toThrow(reason);
    // One is of the open.
    expect(sockets()).toHaveLength(21);
  });

  it("replaces a session that it ends, also when the peer does not hear the end", async () => {
    const deaf = await openDeafRelay(url());
    const sockets = socketsTo(deaf);
    const { opening, sessions } = open({ url: deaf, sessions: 1, statementTimeoutMs: 500 });
    const library = watched(await opening);
    const read = sealedInputReader(library, patient);
    const unlock = await lock();
    expect(await read(run)).toEqual(unavailable);
    await expect(library.calls[0]).rejects.toMatchObject({ code: "57014" });
    await unlock();
    expect(await read(run)).toEqual({ sealed });
    expect(sockets()).toHaveLength(2);
    expect(openOf(sockets())).toHaveLength(1);
    await becomes(sessions, 1);
  });

  it("closes with one read under way and another that waits for a session", async () => {
    const { relay, sockets } = await relayed();
    const { opening, sessions, blocked } = open({
      url: relay.url,
      sessions: 1,
      connectionTimeoutMs: 2_000,
      statementTimeoutMs: 3_000,
    });
    const reads = await opening;
    const library = watched(reads);
    const read = sealedInputReader(library, { ...patient, maxConcurrent: 2 });
    await lock();
    const reading = [read(run), read(run)];
    await becomes(blocked, 1);
    await reads.close();
    expect(sockets().map(socket => socket.destroyed)).toEqual([true]);
    expect(await Promise.all(reading)).toEqual([unavailable, unavailable]);
    // Cut off, not waited for until the server ended the statement.
    await expect(library.calls[0]).rejects.toThrow("Connection terminated unexpectedly");
    // The server looks for its client again only once the statement ends.
    await becomes(sessions, 0);
    expect(await read(run)).toEqual(unavailable);
    await reads.close();
  });

  it("leaves no session when the library refuses the database", async () => {
    await asAdmin("ALTER TABLE dbos.workflow_status ADD COLUMN shard_key text", database);
    onTestFinished(async () => {
      await asAdmin("ALTER TABLE dbos.workflow_status DROP COLUMN shard_key", database);
    });
    const { relay, sockets } = await relayed();
    const { opening } = open({ url: relay.url });
    await expect(opening).rejects.toThrow("sharded");
    expect(sockets().map(socket => socket.destroyed)).toEqual([true]);
  });
});
