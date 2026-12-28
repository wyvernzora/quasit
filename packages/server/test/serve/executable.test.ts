import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

import { expect, test } from "vitest";

import { apiServer, call } from "../support/api-workspace.js";
import { echo, serverWorkspace } from "../support/server-workspace.js";

const main = fileURLToPath(new URL("../../dist/main.js", import.meta.url));

const usage =
  "Usage: quasit serve --workspace <path> [--ref <name>] [--memory] [--settings <file>] [--overlays] [--save] [--publish] [--grace-seconds <n>] [--health-port <n>] [--api-port <n>]";

test("quasit serve stays up until SIGTERM and then exits 0", async () => {
  const workspace = await serverWorkspace(echo);
  const child = spawn(process.execPath, [main, "serve", "--workspace", workspace, "--memory"], {
    env: { HOME: workspace },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  const ready = Promise.withResolvers<undefined>();
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
    if (stdout.includes('"ready"')) {
      ready.resolve(undefined);
    }
  });
  const exited = once(child, "exit") as Promise<[number | null]>;
  await ready.promise;
  await new Promise(resolve => setTimeout(resolve, 200));
  expect(child.exitCode).toBe(null);
  child.kill("SIGTERM");
  const [code] = await exited;
  expect(code).toBe(0);
  const events = stdout
    .trim()
    .split("\n")
    .map(line => JSON.parse(line) as Record<string, unknown>);
  expect(events).toEqual([
    { level: "info", msg: "ready", workspace, tasks: 1, workflows: 0, history: "memory" },
    { level: "info", msg: "stopping", signal: "SIGTERM", graceSeconds: 25 },
    { level: "info", msg: "stopped" },
  ]);
}, 30000);

test("quasit serve drains and exits 0 when its stdout reader goes away", async () => {
  const workspace = await serverWorkspace(echo);
  const child = spawn(process.execPath, [main, "serve", "--workspace", workspace, "--memory"], {
    env: { HOME: workspace },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const ready = Promise.withResolvers<undefined>();
  child.stdout.on("data", (chunk: Buffer) => {
    if (chunk.toString().includes('"ready"')) {
      ready.resolve(undefined);
    }
  });
  const exited = once(child, "exit") as Promise<[number | null]>;
  await ready.promise;
  child.stdout.destroy();
  child.kill("SIGTERM");
  const [code] = await exited;
  expect(stderr).toBe("");
  expect(code).toBe(0);
}, 5000);

test("quasit list prints the contracts of a running server and exits 0", async () => {
  const { port } = await apiServer();
  const child = spawn(process.execPath, [main, "list", "--server", `http://127.0.0.1:${String(port)}`], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const [code] = (await once(child, "exit")) as [number | null];
  const answered = await call(port, "GET", "/contracts");
  expect({ code, stdout, stderr }).toEqual({
    code: 0,
    stdout: JSON.stringify(answered.json, null, 2) + "\n",
    stderr: "",
  });
}, 10000);

test.each([[[]], [["start", "echo"]], [["runs", "list"]], [["demo", "open"]], [["serve"]]])(
  "quasit %j prints the usage and exits 2",
  async args => {
    const child = spawn(process.execPath, [main, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    const [code] = (await once(child, "exit")) as [number | null];
    expect({ code, stdout, stderr }).toEqual({ code: 2, stdout: "", stderr: usage + "\n" });
  },
  10000,
);

test("quasit serve without DATABASE_URL or --memory exits 1 with the start-up message", async () => {
  const workspace = await serverWorkspace(echo);
  const child = spawn(process.execPath, [main, "serve", "--workspace", workspace], {
    env: { HOME: workspace },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const [code] = (await once(child, "exit")) as [number | null];
  expect({ code, stderr }).toEqual({ code: 1, stderr: "" });
  expect(JSON.parse(stdout)).toEqual({
    level: "error",
    msg: "start-up failed",
    workspace,
    error:
      "Set DATABASE_URL to keep run history in Postgres, or pass --memory to keep it in memory until the server stops",
  });
}, 10000);
