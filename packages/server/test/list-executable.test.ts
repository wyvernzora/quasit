import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, onTestFinished, test } from "vitest";

const main = fileURLToPath(new URL("../dist/main.js", import.meta.url));

/** Run the executable with `args` and resolve with its status and what it printed, once it has exited. */
async function exited(args: string[], onStdout?: (stdout: NodeJS.ReadableStream & { destroy(): void }) => void) {
  const child = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  if (onStdout) {
    onStdout(child.stdout);
  } else {
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
  }
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const [status] = (await once(child, "close")) as [number | null];
  return { status, stdout, stderr };
}

/** A module for `--import` that fails any import of the server: the inference driver or the serve command. */
const refusingServer = `import { registerHooks } from "node:module";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@quasit/driver-inference" || specifier.endsWith("/serve/command.js"))
      throw new Error("The server was imported");
    return next(specifier, context);
  },
});`;
const refuse = ["--import", "data:text/javascript," + encodeURIComponent(refusingServer)];

test("a client command runs without importing the server, which only serving imports", async () => {
  expect(await exited([...refuse, main, "list", "--server", "http://127.0.0.1:1"])).toEqual({
    status: 1,
    stdout: "",
    stderr: "No complete answer came from http://127.0.0.1:1\n",
  });
  // The hook does bite: serving needs the server, so it fails.
  expect(await exited([...refuse, main])).toEqual({ status: 1, stdout: "", stderr: "The server failed\n" });
});

test("a reader that closes before it has the whole listing fails the command with one line and no stack", async () => {
  // About a megabyte, far more than a pipe holds, so the command is still writing when the reader goes away.
  const tool = { kind: "connection", driver: "mcp", description: "x".repeat(1000), input: {}, output: {} };
  const tools = Array.from({ length: 1000 }, (_, index) => ({ name: `svc/t${String(index)}`, ...tool }));
  const server = createServer((_, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ tools, unreachable: [], unusable: [] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const closing = (stdout: NodeJS.ReadableStream & { destroy(): void }) =>
    stdout.once("data", () => {
      stdout.destroy();
    });
  expect(await exited([main, "list", "--server", `http://127.0.0.1:${String(port)}`], closing)).toEqual({
    status: 1,
    stdout: "",
    stderr: "The answer could not be written to stdout\n",
  });
});

test("a reader that closes while a command still prints lines fails it with one line and no stack", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "quasit-cases-"));
  onTestFinished(() => rm(workspace, { recursive: true, force: true }));
  await mkdir(join(workspace, "tasks/a/cases"), { recursive: true });
  await writeFile(join(workspace, "tasks/a/task.yaml"), "description: x\n");
  // Each case prints a line of its own, so writes go on failing after the first one did.
  for (let index = 0; index < 20; index++) {
    await writeFile(join(workspace, `tasks/a/cases/c${String(index)}.json`), "{}");
  }
  const ran = { runId: "r1", task: "a", startedAt: 1, status: "succeeded" };
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      const body =
        request.url === "/commit" ? {} : request.method === "POST" ? { runId: "r1" } : { run: ran, events: [] };
      response.writeHead(request.method === "POST" ? 202 : 200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const closing = (stdout: NodeJS.ReadableStream & { destroy(): void }) =>
    stdout.once("data", () => {
      stdout.destroy();
    });
  const args = [main, "test", "--server", `http://127.0.0.1:${String(port)}`, "--workspace", workspace];
  expect(await exited(args, closing)).toEqual({
    status: 1,
    stdout: "",
    stderr: "The answer could not be written to stdout\n",
  });
});
