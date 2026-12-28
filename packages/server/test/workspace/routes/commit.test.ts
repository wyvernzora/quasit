import { rm } from "node:fs/promises";
import { join } from "node:path";

import { expect, onTestFinished, test, vi } from "vitest";

import type { CommitSummary, GitRepository } from "@quasit/catalog";
import { inMemoryRunStore, runReader, type Engine } from "@quasit/core";

import { git } from "../../../../../test/git-fixture.js";
import { serveMcp, text } from "../../../../driver-mcp/test/mcp-server.js";
import { apiApp } from "../../../src/api/app.js";
import { heldResponse } from "../../support/api-document.js";
import { apiServer, call } from "../../support/api-workspace.js";
import { echoing, repository, serveAt } from "../../support/ref-workspace.js";
import { api, base, pullServer, pullSettings } from "../../support/pull-workspace.js";
import { settingsFile } from "../../support/server-workspace.js";

vi.setConfig({ testTimeout: 60_000 });

/** The fixture's committer date, which every commit it makes carries. */
const committedAt = Date.parse("2026-01-01T00:00:00Z");

test("GET /commit names the deployed commit, and the new one once a pull has moved it", async () => {
  const { port, head, advance, pull } = await pullServer();
  const described = { message: "Change tasks", committedAt };
  expect(await call(port, "GET", "/commit")).toMatchObject({ status: 200, json: { commit: head, ...described } });
  const next = await advance(echoing("second"));
  expect((await pull()).json).toMatchObject({ commit: next, changed: true });
  expect(await call(port, "GET", "/commit")).toMatchObject({ status: 200, json: { commit: next, ...described } });
  const posted = await call(port, "POST", "/commit", "{}");
  expect({ status: posted.status, allow: posted.headers.allow }).toEqual({ status: 405, allow: "GET, HEAD" });
});

test("GET /commit answers the subject line of a multi-line message and the committer date, not the author's", async () => {
  const { root } = await repository(echoing("first"));
  git(root, "commit", "-q", "--allow-empty", "--date=2025-06-01T00:00:00Z", "-m", "Say first\n\nThe body says why.");
  const head = git(root, "rev-parse", "HEAD");
  const { port } = await serveAt(root, "main");
  const answer = await call(port, "GET", "/commit");
  expect([answer.status, answer.json]).toEqual([200, { commit: head, message: "Say first", committedAt }]);
});

test("GET /commit of a repository that can no longer be read is unavailable, and the server stays up", async () => {
  const { root } = await repository(echoing("first"));
  const { port } = await serveAt(root, "main");
  await rm(join(root, ".git/objects"), { recursive: true });
  expect(await call(port, "GET", "/commit")).toMatchObject({ status: 503, json: { code: "unavailable" } });
  expect(await call(port, "GET", "/runs")).toMatchObject({ status: 200 });
});

test("GET /commit of a server that reads a working tree names none", async () => {
  const { port } = await apiServer();
  expect(await call(port, "GET", "/commit")).toMatchObject({ status: 200, json: {} });
  expect((await call(port, "GET", "/commit")).text).toBe("{}");
});

test("GET /commit asks no connection for its tools, as a listing would", async () => {
  let listed = 0;
  const wiki = await serveMcp([
    {
      get definition() {
        listed++;
        return { name: "search", inputSchema: { type: "object" as const } };
      },
      call: () => text(""),
    },
  ]);
  const settings = pullSettings({ api, wiki: { driver: "mcp", url: wiki.url } });
  const { port, head } = await pullServer({ ...base, [settingsFile]: settings });
  expect(await call(port, "GET", "/commit")).toMatchObject({ status: 200, json: { commit: head } });
  expect(listed).toBe(0);
  // The connection does list, so a listing would have asked it.
  expect((await call(port, "GET", "/contracts")).text).toContain("wiki/search");
  expect(listed).toBeGreaterThan(0);
});

/** The API alone, over a repository whose `commits` is `commits`, deployed at `head`, with a deadline of 5 seconds. */
function commitApp(head: string, commits: GitRepository["commits"]) {
  const repository = { commits } as unknown as GitRepository;
  return apiApp(
    {
      engine: {} as Engine,
      tasks: { snapshot: () => Promise.reject(new Error("unused")) },
      reader: runReader(inMemoryRunStore(), () => true),
      notifier: { send: vi.fn(), watch: vi.fn() },
      log: vi.fn(),
      track: () => undefined,
      maxBytes: () => 1048576,
      tokens: () => Promise.resolve([]),
      contracts: () => Promise.reject(new Error("unused")),
      check: { overlays: false, check: vi.fn(), timeoutMs: 5000 },
    },
    () => true,
    undefined,
    { repository, commit: () => head },
  );
}

test("GET /commit waits for git at most the check's deadline, and a later request is answered", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const head = "a".repeat(40);
  const described: CommitSummary = { commit: head, message: "Say first", committedAt };
  const asked = Promise.withResolvers<undefined>();
  const commits = vi
    .fn<GitRepository["commits"]>()
    .mockImplementationOnce(() => {
      asked.resolve(undefined);
      return new Promise<CommitSummary[]>(() => undefined);
    })
    .mockResolvedValue([described]);
  const app = commitApp(head, commits);
  const get = () =>
    Promise.resolve(app.request("/commit", { headers: { host: "localhost" } })).then(response =>
      heldResponse("GET", "/commit", response),
    );
  const answered = get();
  await asked.promise;
  let settled = false;
  void answered.then(() => (settled = true));
  await vi.advanceTimersByTimeAsync(4999);
  expect(settled).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(settled).toBe(true);
  const late = await answered;
  expect({ status: late.status, json: await late.json() }).toEqual({ status: 504, json: { code: "timeout" } });
  const next = await get();
  expect({ status: next.status, json: await next.json() }).toEqual({ status: 200, json: described });
});

test("GET /commit stops waiting for git when the client goes away, well before the deadline", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const asked = Promise.withResolvers<undefined>();
  const commits = vi.fn<GitRepository["commits"]>(() => {
    asked.resolve(undefined);
    return new Promise<CommitSummary[]>(() => undefined);
  });
  const app = commitApp("a".repeat(40), commits);
  const leaving = new AbortController();
  const sent = new Request("http://localhost/commit", { headers: { host: "localhost" }, signal: leaving.signal });
  const answered = Promise.resolve(app.request(sent)).then(response => heldResponse("GET", "/commit", response));
  await asked.promise;
  let settled = false;
  void answered.then(() => (settled = true));
  leaving.abort();
  // No time passes, so only the client's leaving can end the wait.
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).toBe(true);
});
