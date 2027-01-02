import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { type AddressInfo, createServer as createNetServer, type Socket } from "node:net";
import { text } from "node:stream/consumers";
import { setTimeout } from "node:timers/promises";

import { expect, it, onTestFinished, vi } from "vitest";

import { readSelection } from "@quasit/api/internal";

import { holdLock } from "../support/durable/lock.js";
import { createTask } from "../support/durable/saves.js";
import { fakeKey } from "../support/fake-key.js";
import { senderTo, there } from "../support/saved/api.js";
import { published, saved, started } from "../support/saved/commands.js";
import { endLockSession, endOtherSessions, ownDatabase } from "../support/server/saved.js";

import { main, serveProcess } from "./process.js";

vi.setConfig({ testTimeout: 60_000 });

const startMs = 30_000;
/** Who waits for the key-value entries. */
const waiting = "SELECT FROM pg_locks WHERE relation = 'quasit_kv'::regclass AND NOT granted";

const served = (url: string, ...args: string[]) =>
  serveProcess({ DATABASE_URL: url, QUASIT_ENCRYPTION_KEY: fakeKey(1).toString("base64") }, args);

/** A port that something listens on until `free`. */
async function takenPort() {
  const taken = createServer();
  taken.listen(0, "127.0.0.1");
  await once(taken, "listening");
  const free = async () => {
    taken.close();
    await once(taken, "close");
  };
  return { port: String((taken.address() as AddressInfo).port), free };
}

/** What the port answers, each answer that differs from the one before, until it is `200`. */
async function healthOf(port: string) {
  const seen: number[] = [];
  while (seen.at(-1) !== 200) {
    const status = await fetch(`http://127.0.0.1:${port}/healthz`).then(
      answer => answer.status,
      () => undefined,
    );
    if (status !== undefined && status !== seen.at(-1)) {
      seen.push(status);
    }
    await setTimeout(10);
  }
  return seen;
}

it("serves a new database until a signal, and the next process has what was saved", async () => {
  const { url } = await ownDatabase();
  const { port, free } = await takenPort();
  await free();
  const first = served(url, "--api-port", "0", "--health-port", port);
  const ready = first.next("ready", startMs);
  expect(await healthOf(port)).toEqual([503, 200]);
  const { apiPort, ...line } = await ready;
  expect(line).toEqual({ level: "info", msg: "ready", runs: "running", healthPort: Number(port), asksForToken: false });
  const draft = await saved(senderTo(Number(apiPort)), [createTask("plain", "export default () => ({});\n")]);
  const statusOf = async (path: string) => (await fetch(`http://127.0.0.1:${String(apiPort)}${path}`)).status;
  expect([await statusOf("/"), await statusOf("/runs")]).toEqual([200, 404]);
  const metrics = await (await fetch(`http://127.0.0.1:${port}/metrics`)).text();
  expect(metrics).toContain("quasit_inference_sessions_active 0");
  first.child.kill("SIGTERM");
  expect(await first.exit(startMs)).toBe(0);
  expect(first.lines.at(-1)).toEqual({ level: "info", msg: "stopped" });

  const second = served(url, "--api-port", "0", "--hold");
  const held = await second.next("ready", startMs);
  expect(held).toMatchObject({ runs: "held" });
  const via = senderTo(Number(held.apiPort));
  const { taskId } = there(draft.tasks[0]);
  const { tasks } = await readSelection({ taskIds: [taskId], caseIds: [] }, { via });
  expect(tasks).toMatchObject([{ taskId }]);
});

it("fails at a port that is taken before it opens the database", async () => {
  const { url, db } = await ownDatabase();
  const { port, free } = await takenPort();
  onTestFinished(free);
  const server = served(url, "--api-port", port);
  expect(await server.exit(startMs)).toBe(1);
  expect(server.lines).toEqual([
    { level: "error", msg: "start-up failed", error: "The API port could not be opened (EADDRINUSE)" },
  ]);
  expect((await db.query("SELECT FROM pg_tables WHERE schemaname = 'public'")).rowCount).toBe(0);
});

it("drains and ends with 0 when the reader of its log has gone away", async () => {
  const { url } = await ownDatabase();
  const { child, output, next, exit } = served(url);
  await next("ready", startMs);
  child.stdout.destroy();
  child.kill("SIGTERM");
  expect(await exit(startMs)).toBe(0);
  expect(output.stderr).toBe("");
});

it("ends when the lock of its database is lost, without any signal", async () => {
  const { url, db } = await ownDatabase();
  const server = served(url);
  await server.next("ready", startMs);
  expect((await db.query(endLockSession)).rowCount).toBe(1);
  expect(await server.exit(startMs)).toBe(1);
  expect(server.lines.slice(1)).toEqual([
    { level: "error", msg: "database lost" },
    { level: "error", msg: "shutdown failed", error: "The database was lost" },
  ]);
});

it("logs the loss of its other connections as lines without the text of the error", async () => {
  const { url, db } = await ownDatabase();
  const server = served(url);
  await server.next("ready", startMs);
  const warned = server.next("library warning", startMs);
  expect((await db.query(endOtherSessions)).rowCount).toBeGreaterThan(0);
  await warned.catch(() => undefined);
  server.child.kill("SIGTERM");
  expect(await server.exit(startMs)).toBe(0);
  expect(server.output.stderr).toBe("");
  const told = server.lines.filter(({ msg }) => msg === "library warning");
  expect(new Set(told.flatMap(Object.keys))).toEqual(new Set(["level", "msg"]));
});

it("ends only once a reader that is behind has the last line", async () => {
  const database = createNetServer().listen(0, "127.0.0.1");
  onTestFinished(() => {
    database.close();
  });
  await once(database, "listening");
  const url = `postgres://127.0.0.1:${String((database.address() as AddressInfo).port)}/none`;
  // Zeros fill the pipe before the server starts, also one of 1 MiB. Nobody reads from it until the test says so.
  const script = '{ head -c 4000000 /dev/zero & exec "$0" "$1" serve; } | { read go <&3; cat; }';
  const child = spawn("sh", ["-c", `exec 3<&0; ${script}`, process.execPath, main], {
    env: { HOME: "/nonexistent", DATABASE_URL: url, QUASIT_ENCRYPTION_KEY: fakeKey(1).toString("base64") },
    stdio: ["pipe", "pipe", "ignore"],
  });
  onTestFinished(() => {
    child.stdin.end();
  });
  const output = text(child.stdout);
  const [socket] = (await once(database, "connection")) as [Socket];
  socket.destroy();
  await setTimeout(500);
  child.stdin.end("go\n");
  expect(JSON.parse((await output).replaceAll("\0", ""))).toMatchObject({ msg: "start-up failed" });
});

it("ends by itself when a tool of a run does not", async () => {
  const { url, db, database } = await ownDatabase();
  const server = served(url, "--api-port", "0", "--grace-seconds", "1");
  const via = senderTo(Number((await server.next("ready", startMs)).apiPort));
  const look = { alias: "look", select: "kv/get", with: { namespace: "notes" } };
  const code = `import type { Context } from "./types.js";
export default (_: object, { tools }: Context) => tools.look({ key: "k" });
`;
  const draft = await saved(via, [createTask("looking", code, [look])]);
  await published(via);
  // The read waits for the table, whatever becomes of its run.
  const unlock = await holdLock(database, "BEGIN; LOCK TABLE quasit_kv");
  onTestFinished(unlock);
  await started(via, { kind: "task", taskId: there(draft.tasks[0]).taskId, input: {} });
  await vi.waitFor(async () => {
    expect((await db.query(waiting)).rowCount).toBe(1);
  }, startMs);
  server.child.kill("SIGTERM");
  expect(await server.exit(startMs)).toBe(1);
  expect(server.lines.at(-1)).toMatchObject({ msg: "shutdown failed", error: "Some of the runs did not stop" });
});
