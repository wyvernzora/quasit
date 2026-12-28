import { once } from "node:events";
import { readdir } from "node:fs/promises";
import { createServer } from "node:net";
import { join, relative } from "node:path";
import { setImmediate } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";

import { codes, QuasitError, type RunHandle, type TaskDriver } from "@quasit/core";

import type { Server } from "../../src/server/host.js";
import { parse } from "../../src/serve/arguments.js";
import { serveCommand } from "../../src/serve/command.js";
import { heldResponse } from "../support/api-document.js";
import { echoing, repository } from "../support/ref-workspace.js";
import {
  connectionSettings,
  echo,
  fakeInference,
  inference,
  serverWorkspace,
  withServer,
} from "../support/server-workspace.js";
import { connections, idle } from "../support/connection-spy.js";
import { named, settingsFile, triggerFiles } from "../support/trigger-workspace.js";

const opened = vi.hoisted(() => ({
  server: Promise.withResolvers<Server>(),
  /** Replaces the opened server as the command sees it. */
  wrap: undefined as ((server: Server) => Server) | undefined,
}));

vi.mock("../../src/server/open.js", async original => {
  const actual = await original<typeof import("../../src/server/open.js")>();
  return {
    ...actual,
    async openServer(...args: Parameters<typeof actual.openServer>) {
      const server = await actual.openServer(...args);
      opened.server.resolve(server);
      return opened.wrap ? opened.wrap(server) : server;
    },
  };
});

vi.mock("@quasit/connections", async original =>
  (await import("../support/connection-spy.js")).spied(await original<typeof import("@quasit/connections")>()),
);

const hold = { "tasks/hold/task.yaml": inference("fake/hold"), "tasks/hold/task.md": "Wait.\n" };
/** Files with one connection that nothing calls in their settings, which `withSettings` starts with. */
const connected = (files: Record<string, string>) => ({
  ...files,
  [settingsFile]: JSON.stringify({ connections: idle }),
});
const withSettings = (workspace: string) => ["--settings", join(workspace, settingsFile)];

/** Signals delivered by the test instead of the operating system. */
function signals() {
  const listeners = new Map<string, (() => void)[]>();
  return {
    on(signal: string, listener: () => void) {
      listeners.set(signal, [...(listeners.get(signal) ?? []), listener]);
    },
    off(signal: string, listener: () => void) {
      listeners.set(
        signal,
        (listeners.get(signal) ?? []).filter(entry => entry !== listener),
      );
    },
    send(signal: string) {
      for (const listener of listeners.get(signal) ?? []) {
        listener();
      }
    },
    count: () => Array.from(listeners.values()).flat().length,
  };
}

interface Overrides {
  inference?: () => Promise<TaskDriver>;
  log?: (line: string) => unknown;
}

function start(args: string[], env: Record<string, string> = {}, overrides: Overrides = {}) {
  opened.server = Promise.withResolvers<Server>();
  opened.wrap = undefined;
  connections.built = 0;
  connections.closed = 0;
  const lines: string[] = [];
  const errors: string[] = [];
  const fake = fakeInference();
  const source = signals();
  const code = serveCommand(args, {
    env,
    signals: source,
    inference: overrides.inference ?? (() => Promise.resolve(fake.driver)),
    output: { log: overrides.log ?? ((line: string) => lines.push(line)), error: (line: string) => errors.push(line) },
  });
  const events = () => lines.map(line => JSON.parse(line) as Record<string, unknown>);
  return { code, lines, errors, fake, source, events };
}

/** Start one held run on the serving engine. */
async function held(serving: ReturnType<typeof start>): Promise<RunHandle> {
  const { engine } = await opened.server.promise;
  const handle = await engine.start("hold", {});
  await serving.fake.holding(1);
  return handle;
}

test("serve reports ready and the first signal drains admitted work before it exits", async () => {
  const workspace = await serverWorkspace(hold);
  const serving = start(["serve", "--workspace", workspace, "--memory"]);
  const run = await held(serving);
  expect(serving.events()).toEqual([
    { level: "info", msg: "ready", workspace, tasks: 1, workflows: 0, history: "memory" },
  ]);
  expect(serving.source.count()).toBe(2);
  serving.source.send("SIGTERM");
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(serving.events().at(-1)).toEqual({ level: "info", msg: "stopping", signal: "SIGTERM", graceSeconds: 25 });
  serving.fake.release();
  await expect(run.result).resolves.toMatchObject({ output: {} });
  await expect(serving.code).resolves.toBe(0);
  expect(serving.events().at(-1)).toEqual({ level: "info", msg: "stopped" });
  expect(serving.source.count()).toBe(0);
});

test("a second signal cancels what is still running", async () => {
  const workspace = await serverWorkspace(hold);
  const serving = start(["serve", "--workspace", workspace, "--memory", "--grace-seconds", "600"]);
  const run = await held(serving);
  serving.source.send("SIGINT");
  serving.source.send("SIGTERM");
  await expect(run.result).rejects.toMatchObject({ code: codes.cancelled });
  await expect(serving.code).resolves.toBe(0);
  expect(serving.events().map(event => event.msg)).toEqual(["ready", "stopping", "cancelling", "stopped"]);
  expect(serving.source.count()).toBe(0);
});

test("a grace of zero cancels at the first signal", async () => {
  const workspace = await serverWorkspace(hold);
  const serving = start(["serve", "--grace-seconds", "0", "--memory", "--workspace", workspace]);
  const run = await held(serving);
  serving.source.send("SIGTERM");
  await expect(run.result).rejects.toMatchObject({ code: codes.cancelled });
  await expect(serving.code).resolves.toBe(0);
});

test("a signal during start-up stops the server once it is ready", async () => {
  const workspace = await serverWorkspace(echo);
  const serving = start(["serve", "--workspace", workspace, "--memory"]);
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
  expect(serving.events().map(event => event.msg)).toEqual(["ready", "stopping", "stopped"]);
});

test("a signal received while the ready line is written is acted on before its emit returns", async () => {
  const workspace = await serverWorkspace(echo);
  const order: string[] = [];
  const serving = start(
    ["serve", "--workspace", workspace, "--memory"],
    {},
    {
      log(line: string) {
        const { msg } = JSON.parse(line) as { msg: string };
        order.push(msg);
        if (msg === "ready") {
          serving.source.send("SIGTERM");
          order.push("emit returned");
        }
      },
    },
  );
  await expect(serving.code).resolves.toBe(0);
  expect(order).toEqual(["ready", "stopping", "emit returned", "stopped"]);
});

test("a signal during start-up stops the server before any workflow polls", async () => {
  const workspace = await serverWorkspace(triggerFiles({ flow: "[{ source: claim, every: 60 }]" }));
  const fake = fakeInference();
  const claims: string[] = [];
  const driver: TaskDriver = {
    ...fake.driver,
    open(artifact, contract, invocation) {
      if (artifact.payload.model !== "fake/claim") {
        return fake.driver.open(artifact, contract, invocation);
      }
      return Promise.resolve({
        run() {
          claims.push("a");
          return Promise.resolve({ items: ["a"] });
        },
        dispose: () => Promise.resolve(),
      });
    },
  };
  const serving = start(
    ["serve", "--workspace", workspace, "--memory", "--settings", join(workspace, settingsFile)],
    {},
    {
      inference() {
        serving.source.send("SIGTERM");
        return Promise.resolve(driver);
      },
    },
  );
  await expect(serving.code).resolves.toBe(0);
  expect(claims).toEqual([]);
  expect(serving.events().map(event => event.msg)).toEqual(["ready", "stopping", "stopped"]);
});

test("a connection reads no secret from the environment, so it is broken until its secret is set", async () => {
  const workspace = await serverWorkspace({
    ...echo,
    [settingsFile]: connectionSettings(
      "api: { driver: http, baseUrl: https://api.test, auth: { header: X-Key, secret: api-key } }",
    ),
  });
  // Every spelling the environment could once have held the value under.
  const env = { "api-key": "private-api-key", QUASIT_SECRET_API_KEY: "private-api-key", API_KEY: "private-api-key" };
  const serving = start(["serve", "--workspace", workspace, "--memory", ...withSettings(workspace)], env);
  await opened.server.promise;
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
  expect(serving.events().filter(event => event.msg === "connection broken")).toEqual([
    { level: "error", msg: "connection broken", name: "api", code: "secret_missing" },
  ]);
  expect(serving.lines.join("\n")).not.toContain("private-api-key");
});

const secret = "private-env-value";

test.each([
  ["a foreign error", new Error("boom " + secret), "The inference driver could not be opened"],
  ["a QuasitError", new QuasitError(codes.unavailable, "No credentials for openai"), "No credentials for openai"],
  [
    "a filesystem error",
    Object.assign(new Error("ENOENT: no such file or directory, open '/" + secret + "'"), { code: "ENOENT" }),
    "The inference driver could not be opened (ENOENT)",
  ],
])("an inference opener that rejects with %s logs only what this codebase wrote", async (_, failure, text) => {
  const workspace = await serverWorkspace(echo);
  const serving = start(
    ["serve", "--workspace", workspace, "--memory"],
    { SECRET: secret },
    { inference: () => Promise.reject(failure) },
  );
  await expect(serving.code).resolves.toBe(1);
  expect(serving.events()).toEqual([{ level: "error", msg: "start-up failed", workspace, error: text }]);
  expect(serving.lines.join("\n")).not.toContain(secret);
});

test("a driver whose stats cannot be read fails start-up by its stage and is closed", async () => {
  const workspace = await serverWorkspace({ ...echo });
  const fake = fakeInference();
  const driver = Object.defineProperty({ ...fake.driver }, "stats", {
    get() {
      throw new QuasitError(codes.internal, "planted-stats-" + secret);
    },
  });
  const serving = start(
    ["serve", "--workspace", workspace, "--memory"],
    {},
    { inference: () => Promise.resolve(driver) },
  );
  await expect(serving.code).resolves.toBe(1);
  expect({ driver: fake.closed, connections: connections.built }).toEqual({ driver: 1, connections: 0 });
  expect(serving.events()).toEqual([
    { level: "error", msg: "start-up failed", workspace, error: "The metrics could not be set up" },
  ]);
  expect(serving.lines.join("\n")).not.toContain(secret);
});

test("a driver that fails to close is logged by its stage without its message", async () => {
  const workspace = await serverWorkspace(connected(echo));
  const fake = fakeInference();
  const driver = { ...fake.driver, close: () => Promise.reject(new Error("boom " + secret)) };
  const serving = start(
    ["serve", "--workspace", workspace, "--memory", ...withSettings(workspace)],
    {},
    { inference: () => Promise.resolve(driver) },
  );
  await opened.server.promise;
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(1);
  expect(serving.events().at(-1)).toEqual({
    level: "error",
    msg: "shutdown failed",
    error: "The engine did not close",
  });
  expect(serving.lines.join("\n")).not.toContain(secret);
  expect(connections.closed).toBe(1);
});

test("the ready line counts the workflows and their events are JSON lines", async () => {
  // The fake driver answers the source with `{}`, so every poll fails for want of an items array.
  const workspace = await serverWorkspace(triggerFiles({ flow: "[{ source: claim, every: 60 }]" }));
  const lines: string[] = [];
  const failed = Promise.withResolvers<undefined>();
  const log = (line: string) => {
    lines.push(line);
    if (line.includes("poll failed")) {
      failed.resolve(undefined);
    }
  };
  const serving = start(
    ["serve", "--workspace", workspace, "--memory", "--settings", join(workspace, settingsFile)],
    {},
    { log },
  );
  await failed.promise;
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
  expect(lines.map(line => JSON.parse(line) as unknown)).toEqual([
    { level: "info", msg: "ready", workspace, tasks: 2, workflows: 1, history: "memory" },
    { level: "error", msg: "poll failed", ...named("flow#claim"), error: codes.invalid },
    { level: "info", msg: "stopping", signal: "SIGTERM", graceSeconds: 25 },
    { level: "info", msg: "stopped" },
  ]);
});

test("notifications are JSON lines without a payload", async () => {
  // The fake driver answers the source with `{}`, so the poll fails and the failure task runs with the notice.
  const files = {
    ...triggerFiles({ flow: "[{ source: claim, every: 60 }]" }),
    "tasks/notify/task.yaml": inference("fake/now"),
    "tasks/notify/task.md": "Notify.\n",
  };
  const workspace = await serverWorkspace(withServer(files, { onFailure: "notify" }));
  const lines: string[] = [];
  const sent = Promise.withResolvers<undefined>();
  const log = (line: string) => {
    lines.push(line);
    if (line.includes("notification sent")) {
      sent.resolve(undefined);
    }
  };
  const serving = start(
    ["serve", "--workspace", workspace, "--memory", "--settings", join(workspace, settingsFile)],
    {},
    { log },
  );
  await sent.promise;
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
  const events = lines.map(line => JSON.parse(line) as Record<string, unknown>);
  const notified: string[] = [];
  const { engine } = await opened.server.promise;
  for await (const run of engine.runs.list()) {
    if (run.task === "notify") {
      notified.push(run.runId);
    }
  }
  expect(notified).toHaveLength(1);
  expect(events).toEqual([
    { level: "info", msg: "ready", workspace, tasks: 3, workflows: 1, history: "memory" },
    { level: "error", msg: "poll failed", ...named("flow#claim"), error: codes.invalid },
    {
      level: "info",
      msg: "notification sent",
      event: "source failing",
      ...named("flow#claim"),
      notificationRunId: notified[0],
    },
    { level: "info", msg: "stopping", signal: "SIGTERM", graceSeconds: 25 },
    { level: "info", msg: "stopped" },
  ]);
});

test("the ready line counts scheduled workflows, whose events are JSON lines without the expression or zone", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(new Date("2027-01-01T00:00:30.000Z"));
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const flow =
    '[{ source: schedule, with: { cron: "0-59/1 * * * *", timezone: Asia/Kolkata } }, ' +
    '{ id: top-of-hour, source: schedule, with: { cron: "@hourly" } }]';
  const workspace = await serverWorkspace(triggerFiles({ flow }));
  const lines: string[] = [];
  const ready = Promise.withResolvers<undefined>();
  const finished = Promise.withResolvers<undefined>();
  const log = (line: string) => {
    lines.push(line);
    if (line.includes("ready")) {
      ready.resolve(undefined);
    }
    if (line.includes("run finished")) {
      finished.resolve(undefined);
    }
  };
  const serving = start(
    ["serve", "--workspace", workspace, "--memory", "--settings", join(workspace, settingsFile)],
    {},
    { log },
  );
  await ready.promise;
  await vi.advanceTimersByTimeAsync(30000);
  await finished.promise;
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
  const events = lines.map(line => JSON.parse(line) as Record<string, unknown>);
  const runId = events[1]?.runId;
  expect(events).toEqual([
    { level: "info", msg: "ready", workspace, tasks: 2, workflows: 2, history: "memory" },
    { level: "info", msg: "run started", ...named("flow#schedule"), runId },
    { level: "info", msg: "run finished", ...named("flow#schedule"), runId, outcome: "succeeded" },
    { level: "info", msg: "stopping", signal: "SIGTERM", graceSeconds: 25 },
    { level: "info", msg: "stopped" },
  ]);
  for (const setting of ["0-59/1", "Asia", "Kolkata", "hourly"]) {
    expect(lines.join("\n")).not.toContain(setting);
  }
});

test("a relative workspace is resolved against the working directory", async () => {
  const workspace = await serverWorkspace(echo);
  const serving = start(["serve", "--workspace", relative(process.cwd(), workspace), "--memory"]);
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
  expect(serving.events()[0]).toEqual({
    level: "info",
    msg: "ready",
    workspace,
    tasks: 1,
    workflows: 0,
    history: "memory",
  });
});

test("with --health-port the ready line carries the port, which answers until shutdown", async () => {
  const workspace = await serverWorkspace(echo);
  const lines: string[] = [];
  const ready = Promise.withResolvers<undefined>();
  const log = (line: string) => {
    lines.push(line);
    ready.resolve(undefined);
  };
  const serving = start(["serve", "--workspace", workspace, "--memory", "--health-port", "0"], {}, { log });
  await ready.promise;
  const { healthPort } = await opened.server.promise;
  expect(healthPort).toEqual(expect.any(Number));
  expect(lines.map(line => JSON.parse(line) as unknown)).toEqual([
    { level: "info", msg: "ready", workspace, tasks: 1, workflows: 0, history: "memory", healthPort },
  ]);
  const answer = await fetch(`http://127.0.0.1:${String(healthPort)}/healthz`, { headers: { connection: "close" } });
  expect(await answer.text()).toBe("ok\n");
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
});

test("with --api-port the ready line carries the port, which answers until shutdown", async () => {
  const workspace = await serverWorkspace(echo);
  const lines: string[] = [];
  const ready = Promise.withResolvers<undefined>();
  const log = (line: string) => {
    lines.push(line);
    ready.resolve(undefined);
  };
  const serving = start(["serve", "--workspace", workspace, "--memory", "--api-port", "0"], {}, { log });
  await ready.promise;
  const { apiPort } = await opened.server.promise;
  expect(apiPort).toEqual(expect.any(Number));
  expect(lines.map(line => JSON.parse(line) as unknown)).toEqual([
    { level: "info", msg: "ready", workspace, tasks: 1, workflows: 0, history: "memory", apiPort },
  ]);
  const answer = await heldResponse(
    "GET",
    "/runs",
    await fetch(`http://127.0.0.1:${String(apiPort)}/runs`, { headers: { connection: "close" } }),
  );
  expect(await answer.json()).toEqual({ runs: [] });
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
});

test.each(["0", "65535"])("--health-port %s is accepted as is", port => {
  expect(parse(["serve", "--workspace", "w", "--health-port", port])?.healthPort).toBe(Number(port));
});

test.each(["0", "65535"])("--api-port %s is accepted as is", port => {
  expect(parse(["serve", "--workspace", "w", "--api-port", port])?.apiPort).toBe(Number(port));
});

test("--overlays turns overlays on, and without it they are off", () => {
  expect(parse(["serve", "--overlays", "--workspace", "w"])?.overlays).toBe(true);
  expect(parse(["serve", "--workspace", "w"])).not.toHaveProperty("overlays");
});

test("with --overlays the ready line says that overlays are on", async () => {
  const workspace = await serverWorkspace(echo);
  const lines: string[] = [];
  const ready = Promise.withResolvers<undefined>();
  const log = (line: string) => {
    lines.push(line);
    ready.resolve(undefined);
  };
  const serving = start(["serve", "--workspace", workspace, "--memory", "--overlays"], {}, { log });
  await ready.promise;
  expect(lines.map(line => JSON.parse(line) as unknown)).toEqual([
    { level: "info", msg: "ready", workspace, tasks: 1, workflows: 0, history: "memory", overlays: true },
  ]);
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
});

test("--save turns saving on and the ready line says so, and without it saving is off", async () => {
  expect(parse(["serve", "--save", "--workspace", "w"])?.save).toBe(true);
  expect(parse(["serve", "--workspace", "w"])).not.toHaveProperty("save");
  const workspace = await serverWorkspace(echo);
  const lines: string[] = [];
  const ready = Promise.withResolvers<undefined>();
  const log = (line: string) => {
    lines.push(line);
    ready.resolve(undefined);
  };
  const serving = start(["serve", "--workspace", workspace, "--memory", "--save"], {}, { log });
  await ready.promise;
  expect(lines.map(line => JSON.parse(line) as unknown)).toEqual([
    { level: "info", msg: "ready", workspace, tasks: 1, workflows: 0, history: "memory", save: true },
  ]);
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
});

test("--publish beside --ref keeps a draft and the ready line says so, and without it the draft is off", async () => {
  expect(parse(["serve", "--publish", "--workspace", "w", "--ref", "main"])?.publish).toBe(true);
  expect(parse(["serve", "--workspace", "w", "--ref", "main"])).not.toHaveProperty("publish");
  const { root, head } = await repository(echoing("commit"));
  const serving = start(["serve", "--workspace", root, "--ref", "main", "--memory", "--publish"]);
  await opened.server.promise;
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
  expect(serving.events()[0]).toEqual({
    level: "info",
    msg: "ready",
    workspace: root,
    ref: "main",
    commit: head,
    tasks: 1,
    workflows: 0,
    history: "memory",
    publish: true,
  });
});

test("--ref is passed on as given, and without it there is no ref", () => {
  expect(parse(["serve", "--workspace", "w", "--ref", "release/v1"])?.ref).toBe("release/v1");
  expect(parse(["serve", "--workspace", "w"])).not.toHaveProperty("ref");
});

test("with --ref the ready line carries the ref and the commit it resolved to", async () => {
  const { root, head } = await repository(echoing("commit"));
  const serving = start(["serve", "--workspace", root, "--ref", "main", "--memory"]);
  await opened.server.promise;
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
  expect(serving.events()[0]).toEqual({
    level: "info",
    msg: "ready",
    workspace: root,
    ref: "main",
    commit: head,
    tasks: 1,
    workflows: 0,
    history: "memory",
  });
  const tree = start(["serve", "--workspace", root, "--memory"]);
  await opened.server.promise;
  tree.source.send("SIGTERM");
  await expect(tree.code).resolves.toBe(0);
  expect(tree.events()[0]).toEqual({
    level: "info",
    msg: "ready",
    workspace: root,
    tasks: 1,
    workflows: 0,
    history: "memory",
  });
});

test("a commit that does not load is logged once as broken before the ready line, which counts no task", async () => {
  const { root, head } = await repository({ ...echoing("commit"), "tasks/bad/task.yaml": "description: Bad\n" });
  const serving = start(["serve", "--workspace", root, "--ref", "main", "--memory"]);
  await opened.server.promise;
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
  const message = expect.stringMatching(`^${head.slice(0, 12)}:tasks/bad/task\\.yaml: `) as string;
  expect(serving.events().slice(0, 2)).toEqual([
    { level: "error", msg: "workspace broken", code: "workspace_invalid", message },
    {
      level: "info",
      msg: "ready",
      workspace: root,
      ref: "main",
      commit: head,
      tasks: 0,
      workflows: 0,
      history: "memory",
    },
  ]);
  expect(serving.events().filter(event => event.msg === "workspace broken")).toHaveLength(1);
});

test("a health port in use fails start-up by its stage and closes the engine, its driver and the connections", async () => {
  const taken = createServer();
  onTestFinished(() => {
    taken.close();
  });
  taken.listen(0);
  await once(taken, "listening");
  const { port } = taken.address() as { port: number };
  const workspace = await serverWorkspace({ ...echo });
  const serving = start(["serve", "--workspace", workspace, "--memory", "--health-port", String(port)]);
  await expect(serving.code).resolves.toBe(1);
  expect(serving.events()).toEqual([
    { level: "error", msg: "start-up failed", workspace, error: "The health port could not be opened (EADDRINUSE)" },
  ]);
  expect(serving.fake.closed).toBe(1);
  expect(connections.built).toBe(0);
  expect(serving.source.count()).toBe(0);
});

/** Every path under the directory, relative to it. */
const tree = (path: string) => readdir(path, { recursive: true }).then(entries => entries.sort());

test("--memory keeps run history in memory and writes nothing under the workspace", async () => {
  const workspace = await serverWorkspace(echo);
  const before = await tree(workspace);
  const serving = start(["serve", "--memory", "--workspace", workspace]);
  const { engine } = await opened.server.promise;
  const { runId } = await engine.invoke("echo", { ok: true });
  serving.source.send("SIGTERM");
  await expect(serving.code).resolves.toBe(0);
  expect(serving.events()[0]).toEqual({
    level: "info",
    msg: "ready",
    workspace,
    tasks: 1,
    workflows: 0,
    history: "memory",
  });
  expect((await engine.runs.read(runId))?.status).toBe("succeeded");
  expect(await tree(workspace)).toEqual(before);
});

test.each([
  [
    "neither DATABASE_URL nor --memory",
    [],
    {},
    "Set DATABASE_URL to keep run history in Postgres, or pass --memory to keep it in memory until the server stops",
  ],
  [
    "an empty DATABASE_URL and no --memory",
    [],
    { DATABASE_URL: "" },
    "Set DATABASE_URL to keep run history in Postgres, or pass --memory to keep it in memory until the server stops",
  ],
  [
    "both DATABASE_URL and --memory",
    ["--memory"],
    { DATABASE_URL: "postgres://planted-user:planted-password@127.0.0.1:1/planted-database" },
    "DATABASE_URL and --memory both choose where run history is kept: give one",
  ],
])("a start with %s fails with exit 1 before it opens anything", async (_, flags, env, error) => {
  const workspace = await serverWorkspace({ ...echo });
  let drivers = 0;
  const serving = start(["serve", "--workspace", workspace, ...flags], env, {
    inference: () => {
      drivers++;
      return Promise.resolve(fakeInference().driver);
    },
  });
  await expect(serving.code).resolves.toBe(1);
  expect(serving.events()).toEqual([{ level: "error", msg: "start-up failed", workspace, error }]);
  expect(serving.errors).toEqual([]);
  expect({ drivers, connections: connections.built }).toEqual({ drivers: 0, connections: 0 });
  expect(serving.lines.join("\n")).not.toContain("planted");
  expect(serving.source.count()).toBe(0);
});

test("a log that cannot be written changes nothing and the server still drains and closes once", async () => {
  const workspace = await serverWorkspace(connected(hold));
  const log = () => {
    throw new Error("write EPIPE");
  };
  const serving = start(["serve", "--workspace", workspace, "--memory", ...withSettings(workspace)], {}, { log });
  const run = await held(serving);
  serving.source.send("SIGTERM");
  serving.fake.release();
  await expect(run.result).resolves.toMatchObject({ output: {} });
  await expect(serving.code).resolves.toBe(0);
  expect(serving.fake.closed).toBe(1);
  expect(connections.closed).toBe(1);
  expect(serving.source.count()).toBe(0);
});

test("a log that rejects leaves no unhandled rejection and the server still drains and closes once", async () => {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  try {
    const workspace = await serverWorkspace(connected(hold));
    const log = () => Promise.reject(new Error("write EPIPE"));
    const serving = start(["serve", "--workspace", workspace, "--memory", ...withSettings(workspace)], {}, { log });
    const run = await held(serving);
    serving.source.send("SIGTERM");
    serving.fake.release();
    await expect(run.result).resolves.toMatchObject({ output: {} });
    await expect(serving.code).resolves.toBe(0);
    await setImmediate();
    expect(unhandled).not.toHaveBeenCalled();
    expect(serving.fake.closed).toBe(1);
    expect(connections.closed).toBe(1);
  } finally {
    process.off("unhandledRejection", unhandled);
  }
});

test("an unexpected failure after start-up closes the server before the command settles", async () => {
  const workspace = await serverWorkspace(connected(hold));
  const failure = new Error("Unexpected");
  const serving = start(["serve", "--workspace", workspace, "--memory", ...withSettings(workspace)]);
  opened.wrap = server => ({
    ...server,
    get tasks(): number {
      throw failure;
    },
  });
  await expect(serving.code).rejects.toBe(failure);
  expect(serving.fake.closed).toBe(1);
  expect(connections.closed).toBe(1);
  expect(serving.source.count()).toBe(0);
});

test.each([
  [[]],
  [["serve"]],
  [["serve", "--workspace"]],
  [["serve", "--workspace", ""]],
  [["serve", "--grace-seconds", "5"]],
  [["serve", "--workspace", "w", "--workspace", "v"]],
  [["serve", "--workspace", "w", "--verbose", "1"]],
  [["serve", "--workspace", "w", "--grace-seconds", "-1"]],
  [["serve", "--workspace", "w", "--grace-seconds", "1.5"]],
  [["serve", "--workspace", "w", "--grace-seconds", "soon"]],
  [["serve", "--workspace", "w", "--grace-seconds", "2147484"]],
  [["serve", "w"]],
  [["serve", "--workspace", "--grace-seconds"]],
  [["serve", "--grace-seconds", "5", "--workspace", "--verbose"]],
  [["serve", "--workspace", "w", "--state", "s"]],
  [["serve", "--memory"]],
  [["serve", "--workspace", "w", "--memory", "--memory"]],
  [["serve", "--workspace", "w", "--memory", "yes"]],
  [["serve", "--workspace", "--memory"]],
  [["serve", "--memory", "--workspace"]],
  [["serve", "--workspace", "w", "--memory=true"]],
  [["serve", "--workspace", "w", "--health-port"]],
  [["serve", "--workspace", "w", "--health-port", ""]],
  [["serve", "--workspace", "w", "--health-port", "-1"]],
  [["serve", "--workspace", "w", "--health-port", "65536"]],
  [["serve", "--workspace", "w", "--health-port", "80.5"]],
  [["serve", "--workspace", "w", "--health-port", "http"]],
  [["serve", "--workspace", "w", "--health-port", "8080", "--health-port", "8081"]],
  [["serve", "--workspace", "w", "--health-port", "--grace-seconds"]],
  [["serve", "--health-port", "8080"]],
  [["serve", "--workspace", "w", "--api-port", "65536"]],
  [["serve", "--workspace", "w", "--api-port", "http"]],
  [["serve", "--workspace", "w", "--api-port", "8080", "--api-port", "8081"]],
  [["serve", "--workspace", "w", "--api-port", "--health-port"]],
  [["serve", "--workspace", "w", "--ref"]],
  [["serve", "--workspace", "w", "--ref", ""]],
  [["serve", "--workspace", "w", "--ref", "main", "--ref", "v1"]],
  [["serve", "--workspace", "w", "--ref", "--memory"]],
  [["serve", "--ref", "main", "--memory"]],
  [["serve", "--workspace", "w", "--overlays", "--overlays"]],
  [["serve", "--workspace", "w", "--overlays", "yes"]],
  [["serve", "--workspace", "w", "--overlays=true"]],
  [["serve", "--workspace", "w", "--save", "--save"]],
  [["serve", "--workspace", "w", "--save", "yes"]],
  [["serve", "--workspace", "w", "--publish"]],
  [["serve", "--workspace", "w", "--memory", "--publish"]],
  [["serve", "--workspace", "w", "--ref", "main", "--publish", "--publish"]],
  [["serve", "--workspace", "w", "--ref", "main", "--publish", "yes"]],
])("usage errors exit 2: %j", async args => {
  const serving = start(args);
  await expect(serving.code).resolves.toBe(2);
  expect(serving.errors).toEqual([
    "Usage: quasit serve --workspace <path> [--ref <name>] [--memory] [--settings <file>] [--overlays] [--save] [--publish] [--grace-seconds <n>] [--health-port <n>] [--api-port <n>]",
  ]);
  expect(serving.lines).toEqual([]);
  expect(serving.source.count()).toBe(0);
});
