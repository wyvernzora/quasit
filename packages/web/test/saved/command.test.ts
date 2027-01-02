import { inspect } from "node:util";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { headsOf, refusal, savedApi, workspaceOf } from "../support/saved-api.js";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const lost = () => Promise.reject(new TypeError("Failed to fetch"));
const json = (body: object, status = 200) => Response.json(body, { status });

/** A server that carries each command out once, and answers with the next of `answers` as long as there is one. */
function commandServer(...answers: (() => Response | Promise<Response>)[]) {
  const server = { answers, sent: [] as string[], carriedOut: new Map<string, string>(), isDown: false };
  const workspace = { isRead: true, installationId: "here" };
  const idOf = (body: string) => (JSON.parse(body) as { requestId: string }).requestId;
  const completed = (requestId: string) =>
    json({ state: "completed", requestId, result: { runId: server.carriedOut.get(requestId) }, heads: headsOf() });
  savedApi({
    "/v2/workspace": () =>
      workspace.isRead ? json(workspaceOf({ installationId: workspace.installationId })) : refusal(503),
    "/v2/runs": body => {
      server.sent.push(body);
      const answer = server.answers.shift();
      if (answer) {
        return answer();
      }
      if (!server.carriedOut.has(idOf(body))) {
        server.carriedOut.set(idOf(body), "r" + String(server.carriedOut.size + 1));
      }
      return server.isDown ? lost() : completed(idOf(body));
    },
    "/v2/receipts/lookup": body => {
      const requestId = idOf(body);
      if (server.isDown) {
        return refusal(503);
      }
      return server.carriedOut.has(requestId) ? completed(requestId) : json({ state: "unseen", requestId });
    },
  });
  return Object.assign(server, { workspace });
}

const start = { kind: "task", taskId: "t1", input: {} } as const;
const startedOnce = { state: "completed", answer: { result: { runId: "r1" } } };

const unclear: readonly (readonly [string, () => Response | Promise<Response>])[] = [
  ["no answer", lost],
  ["202", () => json({ state: "pending", requestId: "", heads: headsOf() }, 202)],
  ["the 404 of a proxy", () => new Response("Not Found", { status: 404 })],
  ...[403, 410, 500, 503, 504].map(status => [String(status), () => refusal(status)] as const),
];

test.each(unclear)(
  "after %s a command is sent again as the same bytes, and a second click sends none",
  async (_, answer) => {
    const server = commandServer(answer);
    const { startRun } = await import("../../src/saved/command.js");
    const input = { amount: 1 };
    const first = startRun("run/t1", { ...start, input });
    const second = startRun("run/t1", start);
    await vi.advanceTimersByTimeAsync(100);
    expect(server.sent).toHaveLength(1);
    input.amount = 2;
    await vi.runAllTimersAsync();
    expect(await second).toBeUndefined();
    expect(await first).toMatchObject(startedOnce);
    expect(server.sent).toHaveLength(2);
    expect(server.sent[1]).toBe(server.sent[0]);
  },
);

test("a refusal is told as one, and nothing is sent again", async () => {
  const server = commandServer(() => refusal(409, "stale"));
  const { commandOf, startRun } = await import("../../src/saved/command.js");
  const refused = startRun("run/t1", start);
  await vi.runAllTimersAsync();
  expect(await refused).toMatchObject({ state: "refused", error: { status: 409 } });
  expect(commandOf("run/t1").state()).toBe("idle");
  expect(server.sent).toHaveLength(1);
});

test("whoever draws the button anew learns what came of the command, and nothing of what it held", async () => {
  const unable = () => refusal(503, "held");
  const server = commandServer(lost, unable, unable, unable);
  const { commandOf, startRun } = await import("../../src/saved/command.js");
  void startRun("run/t1", { ...start, input: { token: "hunter2" } });
  await vi.runAllTimersAsync();
  const { askAgain, outcome, state } = commandOf("run/t1");
  expect([state(), outcome()]).toMatchObject(["unknown", { state: "unknown", error: { details: { reason: "held" } } }]);
  expect(inspect(outcome(), { depth: null })).not.toContain("hunter2");

  askAgain();
  await vi.runAllTimersAsync();
  expect([state(), outcome()]).toMatchObject(["idle", startedOnce]);
  expect(server.carriedOut.size).toBe(1);
  void startRun("run/t1", start);
  expect([state(), outcome()]).toEqual(["sending", undefined]);
});

test("a command that nobody can tell of ends as not known, and asking again settles it", async () => {
  // A restore in between does not show that the first request did nothing.
  const server = commandServer(lost, () => refusal(409, "restore_epoch"));
  server.isDown = true;
  const { commandOf, startRun } = await import("../../src/saved/command.js");
  const { askAgain, giveUp, state } = commandOf("run/t1");
  const first = startRun("run/t1", start);
  await vi.runAllTimersAsync();
  expect(state()).toBe("unknown");
  expect(await startRun("run/t1", start)).toBeUndefined();

  server.isDown = false;
  const sentBefore = server.sent.length;
  askAgain();
  await vi.runAllTimersAsync();
  expect(await first).toMatchObject(startedOnce);
  expect(server.sent).toHaveLength(sentBefore);
  expect([state(), server.carriedOut.size]).toEqual(["idle", 1]);

  server.isDown = true;
  const abandoned = startRun("run/t1", start);
  await vi.runAllTimersAsync();
  giveUp();
  expect(await abandoned).toBeUndefined();
  expect(state()).toBe("idle");
});

type Server = ReturnType<typeof commandServer>;

async function loseWorkspace(server: Server) {
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  server.workspace.isRead = false;
  await refreshWorkspace();
}

async function findWorkspace(server: Server, installationId: string) {
  const { refreshWorkspace } = await import("../../src/saved/workspace.js");
  server.isDown = false;
  Object.assign(server.workspace, { isRead: true, installationId });
  await refreshWorkspace();
  await vi.runAllTimersAsync();
}

test("a command that nobody can tell of is asked about by itself once the server answers again", async () => {
  const server = commandServer(lost);
  server.isDown = true;
  const { commandOf, startRun } = await import("../../src/saved/command.js");
  const started = startRun("run/t1", start);
  await vi.runAllTimersAsync();
  await loseWorkspace(server);
  expect(commandOf("run/t1").state()).toBe("unknown");
  await findWorkspace(server, "here");
  expect(commandOf("run/t1").state()).toBe("idle");
  expect(await started).toMatchObject(startedOnce);
});

test("a page that is hidden while the server is away asks too", async () => {
  const server = commandServer(lost);
  server.isDown = true;
  server.workspace.isRead = true;
  const { commandOf, startRun } = await import("../../src/saved/command.js");
  const { freshWorkspace } = await import("../../src/saved/workspace.js");
  await freshWorkspace();
  server.workspace.isRead = false;
  void startRun("run/t1", start);
  await vi.runAllTimersAsync();
  expect(commandOf("run/t1").state()).toBe("unknown");
  // Seen again, the page reads the workspace for the first time since.
  await findWorkspace(server, "here");
  expect(commandOf("run/t1").state()).toBe("idle");
});

test("what answers again as another installation is never sent the command, which can hold a secret", async () => {
  const server = commandServer(lost);
  server.isDown = true;
  const { commandOf, startRun } = await import("../../src/saved/command.js");
  void startRun("run/t1", start);
  await vi.runAllTimersAsync();
  const sentBefore = server.sent.length;
  // The other installation has no receipt of it.
  server.carriedOut.clear();
  await loseWorkspace(server);
  await findWorkspace(server, "elsewhere");
  await loseWorkspace(server);
  await findWorkspace(server, "elsewhere");
  expect([server.sent.length, commandOf("run/t1").state()]).toEqual([sentBefore, "unknown"]);
});

test.each([
  ["another installation answers", { installationId: "elsewhere" }],
  ["nobody can tell which installation answers", { isRead: false }],
])("a command is not tried again while %s", async (_, workspace) => {
  const server = commandServer(lost);
  const { commandOf, startRun } = await import("../../src/saved/command.js");
  void startRun("run/t1", start);
  await vi.advanceTimersByTimeAsync(100);
  expect(server.sent).toHaveLength(1);
  Object.assign(server.workspace, workspace);
  await vi.runAllTimersAsync();
  expect([server.sent.length, commandOf("run/t1").state()]).toEqual([1, "unknown"]);
});
