import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

import { expect, test, vi } from "vitest";

import type { ReadRun200 } from "@quasit/api";
import { runCommand, runUsage } from "@quasit/client";

import { caseServer, caseWorkspace, captured, fixtureConnection } from "../support/case-workspace.js";

// Every run here starts TypeScript workers and the scripted classifier, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const route = ["support/route-ticket", "--input", '{"id":"open"}'];

test("a run with nothing live exits 1 and prints its trace, where the refused call shows, and calls nothing", async () => {
  const { called, mcp } = await fixtureConnection();
  const workspace = await caseWorkspace(mcp.url);
  const server = await caseServer(workspace);
  const { status, log, error } = await captured(runCommand, [...route, "--server", server, "--workspace", workspace]);
  expect(status).toBe(1);
  expect(error).toEqual([expect.stringMatching(/^Started the run [0-9a-f-]+$/)]);
  const answer = JSON.parse(log[0] ?? "") as ReadRun200;
  expect(answer.run).toMatchObject({ task: "support/route-ticket", status: "failed", test: true });
  const refused = answer.events.filter(event => event.type === "started").find(event => event.mode === "refused");
  expect(refused?.name).toBe("fixture/get-ticket");
  const end = answer.events
    .filter(event => event.type === "finished")
    .find(event => event.invocationId === refused?.invocationId);
  expect(end).toMatchObject({
    status: "failed",
    error: "tool",
    errorText: "Refused in a test run. Name it in live or give it an answer: fixture/get-ticket",
  });
  expect(called).toEqual([]);
});

test("a run with its tools live succeeds and its trace holds the classifier's conversation", async () => {
  const { called, mcp } = await fixtureConnection();
  const workspace = await caseWorkspace(mcp.url);
  const server = await caseServer(workspace);
  const args = [...route, "--server", server, "--live", "fixture/*"];
  const { status, log } = await captured(runCommand, args);
  expect(status).toBe(0);
  const { run, events } = JSON.parse(log[0] ?? "") as ReadRun200;
  expect(run.status).toBe("succeeded");
  expect(called).toEqual(["get-ticket", "read-policy", "conditional-route"]);
  const classifier = events
    .filter(event => event.type === "started")
    .find(event => event.name === "support/classify-message");
  const messages = events.filter(event => event.type === "message" && event.invocationId === classifier?.invocationId);
  expect(messages.length).toBeGreaterThan(0);
});

test("the quasit executable runs the client's run command", async () => {
  const main = fileURLToPath(new URL("../../dist/main.js", import.meta.url));
  const child = spawn(process.execPath, [main, "run"], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const [code] = (await once(child, "exit")) as [number | null];
  expect({ code, stderr }).toEqual({ code: 1, stderr: runUsage + "\n" });
});
