import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test, vi } from "vitest";

import { runCommand, testCommand, testUsage } from "@quasit/client";

import {
  caseServer,
  caseWorkspace,
  captured,
  fixtureConnection,
  unreachableModel,
} from "../../support/case-workspace.js";

// Every run here starts TypeScript workers and the scripted classifier, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

test("a saved case passes with the connection stopped and the model unreachable, and fails once the task changes", async () => {
  const { called, mcp } = await fixtureConnection();
  const workspace = await caseWorkspace(mcp.url);
  const recording = await caseServer(workspace);
  const route = ["support/route-ticket", "--workspace", workspace, "--server", recording];
  const saved = await captured(runCommand, [
    ...route,
    "--input",
    '{"id":"open"}',
    "--live",
    "fixture/*",
    "--save-case",
    "open",
  ]);
  expect(saved.status).toBe(0);
  expect(called).toHaveLength(3);

  // A case that names live targets is replayed with none, so its calls are refused and nothing is called.
  const cases = join(workspace, "tasks/support/route-ticket/cases");
  await writeFile(join(cases, "live.json"), JSON.stringify({ input: { id: "open" }, live: ["fixture/*"] }));
  const live = await captured(testCommand, ["--workspace", workspace, "--server", recording]);
  expect(live).toMatchObject({
    status: 1,
    log: [
      "FAIL support/route-ticket live",
      expect.stringMatching(/^ {2}The run [0-9a-f-]+ failed with tool at "fixture\/get-ticket"$/),
      "ok support/route-ticket open",
    ],
  });
  expect(called).toHaveLength(3);
  await rm(join(cases, "live.json"));

  await mcp.stop();
  const replaying = await caseServer(workspace, unreachableModel);
  const args = ["support/route-ticket", "--workspace", workspace, "--server", replaying];
  expect(await captured(testCommand, args)).toEqual({ status: 0, log: ["ok support/route-ticket open"], error: [] });

  // The server reads the working tree, so the changed task is what the next replay runs.
  const source = join(workspace, "tasks/support/route-ticket/task.ts");
  const text = await readFile(source, "utf8");
  await writeFile(source, text.replace('{ status: "routed", queue }', '{ status: "routed", queue: "review" }'));
  const changed = await captured(testCommand, args);
  expect(changed).toEqual({
    status: 1,
    log: [
      "FAIL support/route-ticket open",
      expect.stringMatching(/^ {2}The run [0-9a-f-]+ gave another output$/),
      '  expected {"queue":"orders","status":"routed"}',
      '  actual   {"queue":"review","status":"routed"}',
    ],
    error: [],
  });
  expect(called).toHaveLength(3);
});

test("the quasit executable runs the client's test command", async () => {
  const main = fileURLToPath(new URL("../../../dist/main.js", import.meta.url));
  const child = spawn(process.execPath, [main, "test", "--bogus"], { stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
  const [code] = (await once(child, "exit")) as [number | null];
  expect({ code, stderr }).toEqual({ code: 1, stderr: testUsage + "\n" });
});
