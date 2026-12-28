import { once } from "node:events";
import { createServer } from "node:http";
import { connect, Server as NetServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";

import { beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { inMemoryRunStore, type RunStore, type RunSummary } from "@quasit/core";

import { openServer } from "../../src/server/open.js";
import { describe } from "../../src/server/stages.js";
import { apiServer, call, runs, settledRun } from "../support/api-workspace.js";
import { connections, idle } from "../support/connection-spy.js";
import { echo, fakeInference, inference, serverWorkspace, settingsFile } from "../support/server-workspace.js";

const secret = "planted-secret-91be";

/** The global Request and Response before this file imports anything or any test starts a server. */
const pristine = vi.hoisted(() => ({ Request: globalThis.Request, Response: globalThis.Response }));

const mocks = vi.hoisted(() => ({
  /** Replaces the store's `interruptUnfinished`, and receives the real one. */
  interrupt: undefined as
    ((actual: () => Promise<readonly RunSummary[]>) => Promise<readonly RunSummary[]>) | undefined,
  /** When set, every listing of the run store waits for this first. */
  listing: undefined as Promise<unknown> | undefined,
  /** When set, every connection the server builds lists its tools by rejecting with this error. */
  failing: undefined as Error | undefined,
  /** The one run store of the test, which every server it opens keeps history in. */
  shared: undefined as RunStore | undefined,
}));

vi.mock("@quasit/core", async original => {
  const actual = await original<typeof import("@quasit/core")>();
  return {
    ...actual,
    inMemoryRunStore() {
      const store = (mocks.shared ??= actual.inMemoryRunStore());
      return {
        ...store,
        async *list() {
          await mocks.listing;
          yield* store.list();
        },
        interruptUnfinished() {
          const real = () => store.interruptUnfinished();
          return mocks.interrupt ? mocks.interrupt(real) : real();
        },
      };
    },
  };
});

vi.mock("@quasit/connections", async original => {
  const spied = (await import("../support/connection-spy.js")).spied(
    await original<typeof import("@quasit/connections")>(),
  );
  return {
    ...spied,
    connectionsOf(...args: Parameters<typeof spied.connectionsOf>) {
      const built = spied.connectionsOf(...args);
      const failing = mocks.failing;
      if (!failing) {
        return built;
      }
      return { ...built, sources: built.sources.map(({ name }) => ({ name, list: () => Promise.reject(failing) })) };
    },
  };
});

beforeEach(() => {
  mocks.interrupt = undefined;
  mocks.failing = undefined;
  mocks.listing = undefined;
  connections.built = 0;
  connections.closed = 0;
  mocks.shared = undefined;
});

/** Record every server that starts listening, so a test can find a listener by its port. */
function listeners() {
  const listen = vi.spyOn(NetServer.prototype, "listen");
  onTestFinished(() => {
    listen.mockRestore();
  });
  const servers = () => listen.mock.contexts as NetServer[];
  const port = (server: NetServer) => (server.address() as { port?: number } | null)?.port;
  const find = (wanted: number | undefined) => servers().find(server => port(server) === wanted);
  return { servers, find, calls: () => listen.mock.calls };
}

/** A task that holds until released, and one connection that nothing calls. */
const hold = {
  "tasks/hold/task.yaml": inference("fake/hold"),
  "tasks/hold/task.md": "Wait.\n",
  [settingsFile]: JSON.stringify({ connections: idle }),
};

test("the API listens on 127.0.0.1 only", async () => {
  const listening = listeners();
  const { port } = await apiServer();
  expect(listening.find(port)?.address()).toEqual({ address: "127.0.0.1", family: "IPv4", port });
});

test("a request whose Host cannot be parsed is answered 400 invalid as JSON by the adapter", async () => {
  const { port } = await apiServer();
  const socket = connect(port, "127.0.0.1");
  socket.on("error", () => undefined);
  await once(socket, "connect");
  let text = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => (text += chunk));
  const ended = new Promise(resolve => socket.on("close", resolve));
  socket.end("GET /runs HTTP/1.1\r\nHost: local host\r\nConnection: close\r\n\r\n");
  await ended;
  const [head = "", body] = text.split("\r\n\r\n");
  expect(head.split("\r\n")[0]).toBe("HTTP/1.1 400 Bad Request");
  expect(head.toLowerCase()).toContain("cache-control: no-store");
  expect(body).toBe(JSON.stringify({ code: "invalid" }));
});

// Node refuses HTTP/1.1 without Host itself, with an empty chunked body. HTTP/1.0 reaches the adapter, which cannot
// build a URL without a host. Node writes its own version in the status line either way.
test.each([
  ["HTTP/1.1", "0\r\n\r\n"],
  ["HTTP/1.0", JSON.stringify({ code: "invalid" })],
])("a %s request without Host never reaches the API and is answered 400", async (version, json) => {
  const { server, port } = await apiServer();
  const socket = connect(port, "127.0.0.1");
  socket.on("error", () => undefined);
  await once(socket, "connect");
  let text = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk: string) => (text += chunk));
  const ended = new Promise(resolve => socket.on("close", resolve));
  const body = '{"task":"echo"}';
  socket.end(`POST /runs ${version}\r\nContent-Type: application/json\r\nContent-Length: 15\r\n\r\n${body}`);
  await ended;
  const split = text.indexOf("\r\n\r\n");
  const answer = { status: text.slice(0, text.indexOf("\r\n")), body: text.slice(split + 4) };
  expect(answer).toEqual({ status: "HTTP/1.1 400 Bad Request", body: json });
  expect(await runs(server)).toEqual([]);
});

test("every request is answered 503 until the unfinished runs are marked, then the API answers", async () => {
  const marking = Promise.withResolvers<undefined>();
  mocks.interrupt = async real => {
    await marking.promise;
    return real();
  };
  const listening = listeners();
  const workspace = await serverWorkspace(echo);
  const fake = fakeInference();
  const opening = openServer({
    workspace,
    memory: true,
    env: {},
    apiPort: 0,
    inference: () => Promise.resolve(fake.driver),
  });
  while (listening.servers().filter(server => server.listening).length === 0) {
    await sleep(5);
  }
  const [api] = listening.servers();
  const port = (api?.address() as { port: number }).port;
  const early = await Promise.all([call(port, "GET", "/runs"), call(port, "POST", "/runs", '{"task":"echo"}')]);
  expect(early.map(got => [got.status, got.json])).toEqual([
    [503, { code: "unavailable" }],
    [503, { code: "unavailable" }],
  ]);
  marking.resolve(undefined);
  const server = await opening;
  onTestFinished(() => server.close({ graceMs: 0 }));
  expect(server.apiPort).toBe(port);
  expect((await call(port, "GET", "/runs")).status).toBe(200);
  expect(await runs(server)).toEqual([]);
});

test("an API port in use fails start-up by its stage, closes what was opened and marks no run", async () => {
  const taken = createServer();
  onTestFinished(() => {
    taken.close();
  });
  taken.listen(0, "127.0.0.1");
  await once(taken, "listening");
  const { port } = taken.address() as { port: number };
  const workspace = await serverWorkspace({ ...echo });
  await inMemoryRunStore().create({ runId: "left-1", task: "echo", startedAt: 1 });
  const listening = listeners();
  const fake = fakeInference();
  const host = {
    workspace,
    memory: true,
    env: {},
    healthPort: 0,
    apiPort: port,
    inference: () => Promise.resolve(fake.driver),
  };
  const failure: unknown = await openServer(host).catch((error: unknown) => error);
  expect(describe(failure, "")).toBe("The API port could not be opened (EADDRINUSE)");
  // The health check, which had opened, and the API, which could not.
  expect(listening.calls()).toEqual([[0], [port, "127.0.0.1"]]);
  expect(listening.servers().map(server => server.listening)).toEqual([false, false]);
  expect([fake.closed, connections.built]).toEqual([1, 0]);
  const left = await inMemoryRunStore().interruptUnfinished();
  expect(left.map(run => run.runId)).toEqual(["left-1"]);
});

test("shutdown closes the API before admission stops and drains a run it started within the grace", async () => {
  const listening = listeners();
  const { server, fake, port, entries } = await apiServer({ ...hold });
  const { runId } = (await call(port, "POST", "/runs", '{"task":"hold"}')).json as { runId: string };
  await fake.holding(1);
  // A request still being answered, which is not idle: its handler waits on a history listing that never ends.
  const listed = Promise.withResolvers<undefined>();
  onTestFinished(() => {
    listed.resolve(undefined);
  });
  mocks.listing = listed.promise;
  const inFlight = call(port, "GET", "/runs").then(
    () => "answered",
    () => "dropped",
  );
  await sleep(50);
  const api = listening.find(port);
  const close = server.engine.close.bind(server.engine);
  const listeningAtClose: boolean[] = [];
  vi.spyOn(server.engine, "close").mockImplementation(options => {
    listeningAtClose.push(api?.listening ?? true);
    return close(options);
  });
  let closed = false;
  const closing = server.close({ graceMs: 60_000 }).then(() => (closed = true));
  expect(listeningAtClose[0]).toBe(false);
  expect(await Promise.race([inFlight, sleep(1000).then(() => "open")])).toBe("dropped");
  await expect(call(port, "GET", "/runs")).rejects.toMatchObject({ code: "ECONNREFUSED" });
  await sleep(20);
  expect(closed).toBe(false);
  expect(connections.closed).toBe(0);
  fake.release();
  await closing;
  expect((await server.engine.runs.read(runId))?.status).toBe("succeeded");
  expect(entries.at(-1)).toEqual({ level: "info", msg: "run finished", runId, task: "hold", outcome: "succeeded" });
  expect(connections.closed).toBe(1);
});

test("no answer quotes a secret that a task throws or a connection fails with, and none allows another origin", async () => {
  mocks.failing = new Error(secret);
  const typescript = "driver: typescript\ninput: { type: object }\noutput: { type: object }\n";
  const files = {
    "tasks/thrower/task.yaml": "description: Throw\n" + typescript,
    "tasks/thrower/task.ts": `export default () => {\n  throw new Error(${JSON.stringify(secret)});\n};\n`,
    "tasks/leaky/task.yaml":
      "description: Read the vault\n" + typescript + "tools: [{ alias: read, target: vault/read }]\n",
    "tasks/leaky/task.ts":
      "export default async (input: object, { tools }: { tools: { read(input: object): Promise<object> } }) =>\n  tools.read({});\n",
    [settingsFile]: JSON.stringify({ connections: { vault: idle.api } }),
  };
  const { port, entries } = await apiServer(files);
  const answers = [];
  for (const task of ["thrower", "leaky"]) {
    const started = await call(port, "POST", "/runs", JSON.stringify({ task }));
    answers.push(started, await settledRun(port, (started.json as { runId: string }).runId));
  }
  answers.push(await call(port, "GET", "/runs"));
  expect(answers.map(got => got.status)).toEqual([202, 200, 202, 200, 200]);
  const statuses = [answers[1], answers[3]].map(got => (got?.json as { run: { status: string } }).run.status);
  expect(statuses).toEqual(["failed", "failed"]);
  for (const { text, headers } of answers) {
    expect(text).not.toContain(secret);
    expect(Object.keys(headers).filter(name => name.startsWith("access-control-"))).toEqual([]);
  }
  expect(JSON.stringify(entries)).not.toContain(secret);
});

test("serving the API leaves the global Request and Response as they were", async () => {
  const { port } = await apiServer();
  expect({ Request: globalThis.Request, Response: globalThis.Response }).toEqual(pristine);
  expect((await call(port, "GET", "/runs")).status).toBe(200);
  expect(globalThis.Request).toBe(pristine.Request);
  expect(globalThis.Response).toBe(pristine.Response);
});
