import { randomBytes } from "node:crypto";
import { rename } from "node:fs/promises";

import { expect, it, onTestFinished, test, vi } from "vitest";

import { type LogEntry, openServer } from "@quasit/server";

import { serve } from "../../../driver-mcp/test/server.js";
import { withPostgres } from "../../../store-postgres/test/database.js";
import { type Answer, apiServer, call, settledRun } from "../support/api-workspace.js";
import { connectionSettings, fakeInference, serverWorkspace, settingsFile } from "../support/server-workspace.js";

// A run starts a task worker, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** A made-up value planted so that any answer, log line or trace that carries it is found. */
const planted = "Bearer planted-made-up-5f1d";

/** A task that posts through the connection and returns the status it got. */
const files = (origin: string) => ({
  "tasks/post/task.yaml":
    "description: Post through the connection\ndriver: typescript\ninput: { type: object }\n" +
    "output: { type: object }\ntools:\n  - alias: tickets\n    target: tickets-api/request\n",
  "tasks/post/task.ts":
    "export default async (input, { tools }) => ({ status: (await tools.tickets({ method: 'POST', path: '/t' })).status });\n",
  [settingsFile]: connectionSettings(
    `tickets-api:\n  driver: http\n  baseUrl: ${origin}\n  auth: { header: Authorization, secret: tickets-token }\n`,
  ),
});

const path = "/settings/connections/tickets-api/auth/secret";
const problem = (code: string, reason: string) => ({
  path,
  code,
  message: `Secret tickets-token for connection tickets-api ${reason} at ${path}`,
});

/** Every answer the server gives, so that the test can search them all. */
function recorder(port: number) {
  const answers: Answer[] = [];
  const ask = async (method: string, route: string, body?: string) => {
    const answer = await call(port, method, route, body);
    answers.push(answer);
    return answer;
  };
  const problems = async () => ((await ask("GET", "/settings")).json as { problems: unknown }).problems;
  const run = async () => {
    const started = await ask("POST", "/runs", JSON.stringify({ task: "post", input: {} }));
    const { runId } = started.json as { runId?: string };
    if (runId === undefined) {
      return started;
    }
    const read = await settledRun(port, runId);
    answers.push(read);
    return read;
  };
  return { answers, ask, problems, run };
}

test("a connection is broken until its secret is set, sends it once set, and is broken again once deleted", async () => {
  const stub = await serve((_, response) => response.writeHead(201).end());
  const { port, entries } = await apiServer(files(stub.origin));
  const { answers, ask, problems, run } = recorder(port);
  expect(await problems()).toEqual([problem("secret_missing", "is not set")]);
  expect((await run()).json).toMatchObject({ run: { status: "failed" } });

  expect((await ask("PUT", "/secrets/tickets-token", JSON.stringify({ value: planted }))).status).toBe(204);
  expect(await problems()).toEqual([]);
  const read = await run();
  expect(read.json).toMatchObject({ run: { status: "succeeded" } });
  expect(stub.received).toMatchObject([{ method: "POST", url: "/t", headers: { authorization: planted } }]);

  expect((await ask("DELETE", "/secrets/tickets-token")).status).toBe(204);
  expect(await problems()).toEqual([problem("secret_missing", "is not set")]);
  expect((await run()).json).toMatchObject({ run: { status: "failed" } });
  expect(stub.received).toHaveLength(1);

  const { runId } = (read.json as { run: { runId: string } }).run;
  for (const route of ["/secrets", "/settings", "/runs", `/runs/${runId}`, "/tasks", "/contracts", "/commit"]) {
    await ask("GET", route);
  }
  expect(answers.length).toBeGreaterThan(15);
  // The value sits in the request the stub received, so a search that cannot find it is a search that looks nowhere.
  expect(JSON.stringify(stub.received)).toContain(planted);
  expect(JSON.stringify(answers) + JSON.stringify(entries)).not.toContain("planted-made-up");
});

test("a secret given a new value makes the next run send the new value", async () => {
  const stub = await serve((_, response) => response.writeHead(201).end());
  const { port } = await apiServer(files(stub.origin));
  const { ask, run } = recorder(port);
  for (const value of ["Bearer made-up-one", "Bearer made-up-two"]) {
    expect((await ask("PUT", "/secrets/tickets-token", JSON.stringify({ value }))).status).toBe(204);
    expect((await run()).json).toMatchObject({ run: { status: "succeeded" } });
  }
  expect(stub.received.map(({ headers }) => headers.authorization)).toEqual([
    "Bearer made-up-one",
    "Bearer made-up-two",
  ]);
});

/** A server over `files`, and what moves its working tree away, where no read can find it whoever runs the test, and back. */
async function movable(origin: string) {
  const { port, workspace } = await apiServer(files(origin));
  return {
    ...recorder(port),
    away: () => rename(workspace, workspace + "-away"),
    back: () => rename(workspace + "-away", workspace),
  };
}

test("a secret set while the workspace cannot be read is sent by the next run", async () => {
  const stub = await serve((_, response) => response.writeHead(201).end());
  const { ask, problems, run, away, back } = await movable(stub.origin);
  await away();
  expect((await ask("PUT", "/secrets/tickets-token", JSON.stringify({ value: planted }))).status).toBe(204);
  expect(await problems()).toEqual([]);
  await back();
  expect((await run()).json).toMatchObject({ run: { status: "succeeded" } });
  expect(stub.received).toMatchObject([{ headers: { authorization: planted } }]);
});

test("a secret deleted while the workspace cannot be read is sent by no later run", async () => {
  const stub = await serve((_, response) => response.writeHead(201).end());
  const { ask, problems, run, away, back } = await movable(stub.origin);
  expect((await ask("PUT", "/secrets/tickets-token", JSON.stringify({ value: planted }))).status).toBe(204);
  expect((await run()).json).toMatchObject({ run: { status: "succeeded" } });
  expect(stub.received).toMatchObject([{ headers: { authorization: planted } }]);
  await away();
  expect((await ask("DELETE", "/secrets/tickets-token")).status).toBe(204);
  expect(await problems()).toEqual([problem("secret_missing", "is not set")]);
  await back();
  expect((await run()).json).toMatchObject({ run: { status: "failed" } });
  expect(stub.received).toHaveLength(1);
});

withPostgres("connections on a Postgres database", url => {
  /** Open a server on the database with the key given, or none. */
  async function open(origin: string, encryptionKey?: string) {
    const entries: LogEntry[] = [];
    const server = await openServer({
      workspace: await serverWorkspace(files(origin)),
      env: { DATABASE_URL: url() },
      encryptionKey,
      apiPort: 0,
      inference: () => Promise.resolve(fakeInference().driver),
      log: entry => entries.push(entry),
    });
    const close = () => server.close({ graceMs: 0 });
    onTestFinished(close);
    return { ...recorder(server.apiPort ?? 0), entries, close };
  }

  it("are broken while the store is off, or while their secret does not decrypt until it is set again", async () => {
    const stub = await serve((_, response) => response.writeHead(201).end());
    const key = randomBytes(32).toString("base64");
    const first = await open(stub.origin, key);
    const auth = { header: "Authorization", secret: "tickets-token" };
    const connections = { "tickets-api": { driver: "http", baseUrl: stub.origin, auth } };
    const settings = JSON.stringify({ version: 0, settings: { workflows: [], connections, server: {} } });
    // A new connection whose secret is not set is refused, so the secret comes first.
    expect((await first.ask("PUT", "/secrets/tickets-token", JSON.stringify({ value: planted }))).status).toBe(204);
    expect((await first.ask("PUT", "/settings", settings)).status).toBe(200);
    expect(await first.problems()).toEqual([]);
    await first.close();

    // Read back at start-up with the same key, so the first run after the restart sends it.
    const again = await open(stub.origin, key);
    expect(await again.problems()).toEqual([]);
    expect((await again.run()).json).toMatchObject({ run: { status: "succeeded" } });
    expect(stub.received).toMatchObject([{ headers: { authorization: planted } }]);
    await again.close();

    const keyless = await open(stub.origin);
    const off = problem("secrets_off", "cannot be read because the secret store is off");
    expect(await keyless.problems()).toEqual([off]);
    await keyless.close();

    const other = await open(stub.origin, randomBytes(32).toString("base64"));
    expect(await other.problems()).toEqual([problem("secret_unreadable", "does not decrypt with the server's key")]);
    expect((await other.ask("PUT", "/secrets/tickets-token", JSON.stringify({ value: planted }))).status).toBe(204);
    expect(await other.problems()).toEqual([]);
    expect((await other.run()).json).toMatchObject({ run: { status: "succeeded" } });
    expect(stub.received).toMatchObject([
      { headers: { authorization: planted } },
      { headers: { authorization: planted } },
    ]);
    await other.close();
    const said = [first, again, keyless, other].map(
      server => JSON.stringify(server.answers) + JSON.stringify(server.entries),
    );
    expect(said.join()).not.toContain("planted-made-up");
  });
});
