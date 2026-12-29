import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test, vi } from "vitest";

import { parseCase } from "@quasit/catalog";
import type { ReadRun200 } from "@quasit/api";
import { runCommand, testCommand } from "@quasit/client";

import {
  caseServer,
  caseWorkspace,
  captured,
  fixtureConnection,
  unreachableModel,
} from "../../support/case-workspace.js";

// Every run here starts TypeScript workers and the scripted classifier, which can take seconds on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

test("a case saved from a run replays with the connection stopped and the model unreachable", async () => {
  const { called, mcp } = await fixtureConnection();
  const workspace = await caseWorkspace(mcp.url);
  const recording = await caseServer(workspace);
  const args = ["support/route-ticket", "--workspace", workspace, "--input", '{"id":"open"}'];
  const saved = await captured(runCommand, [
    ...args,
    "--server",
    recording,
    "--live",
    "fixture/*",
    "--save-case",
    "open",
  ]);
  const path = join(workspace, "tasks/support/route-ticket/cases/open.json");
  expect(saved.status).toBe(0);
  expect(saved.error.slice(1)).toEqual(["Saved the case " + path]);
  const parsed = parseCase(await readFile(path, "utf8"));
  // The TypeScript tasks run again, and the classifier's lookup lies beneath an answered call, so it has no answer.
  expect(parsed).toEqual({
    case: {
      input: { id: "open" },
      live: [],
      answers: {
        "fixture/conditional-route": [
          { input: { id: "open", queue: "orders", version: 1 }, output: { applied: true } },
        ],
        "fixture/get-ticket": [
          {
            input: { id: "open" },
            output: { id: "open", message: "Where is my parcel?", open: true, orderRef: "ORD-123", version: 1 },
          },
        ],
        "support/classify-message": [{ input: { message: "Where is my parcel?" }, output: { category: "order" } }],
      },
      expect: { queue: "orders", status: "routed" },
    },
  });
  expect(called).toEqual(["get-ticket", "read-policy", "conditional-route"]);

  await mcp.stop();
  const replaying = await caseServer(workspace, unreachableModel);
  const replayed = await captured(runCommand, [...args.slice(0, 3), "--server", replaying, "--case", "open"]);
  expect(replayed.status).toBe(0);
  const { events } = JSON.parse(replayed.log[0] ?? "") as ReadRun200;
  const modes = events.flatMap(event => (event.type === "started" ? [[event.name, event.mode]] : []));
  expect(modes).toEqual([
    ["support/route-ticket", undefined],
    ["support/get-ticket", undefined],
    ["fixture/get-ticket", "pinned"],
    ["support/classify-message", "pinned"],
    ["support/route-if-open", undefined],
    ["fixture/conditional-route", "pinned"],
  ]);
  expect(called).toHaveLength(3);
});

test("a case replays with the connection stopped when the classifier has a tool it never called", async () => {
  const { called, mcp } = await fixtureConnection();
  const workspace = await caseWorkspace(mcp.url);
  const manifest = join(workspace, "tasks/support/classify-message/task.yaml");
  await appendFile(manifest, "  - alias: escalate\n    target: fixture/escalate\n");
  const recording = await caseServer(workspace);
  const args = ["support/route-ticket", "--workspace", workspace, "--input", '{"id":"open"}', "--live", "fixture/*"];
  expect((await captured(runCommand, [...args, "--server", recording, "--save-case", "open"])).status).toBe(0);
  const saved = parseCase(await readFile(join(workspace, "tasks/support/route-ticket/cases/open.json"), "utf8"));
  expect("case" in saved && Object.keys(saved.case.answers).sort()).toEqual([
    "fixture/conditional-route",
    "fixture/get-ticket",
    "support/classify-message",
  ]);
  expect(called).not.toContain("escalate");
  await mcp.stop();
  const replaying = await caseServer(workspace, unreachableModel);
  expect(await captured(testCommand, ["--workspace", workspace, "--server", replaying])).toEqual({
    status: 0,
    log: ["ok support/route-ticket open"],
    error: [],
  });
});
